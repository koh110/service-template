import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// local/test 専用 implementation の構造検査(issue #46)。
// 対象は export の命名(local* / mock* / fake* / stub*)と assertLocalOnly の呼び出しから導出する。
// guard の定義と隣接する *.env.test.ts もコードから見つけ、別の台帳は管理しない。
// 検査するのは guard の呼び出し・独自の環境判定・テスト内の matrix 記載まで。
// 実際に拒否されることは、各 package の environment matrix contract test が保証する。
export type LocalOnlyFinding = {
  file: string
  message: string
}

export type LocalOnlyResult = {
  findings: LocalOnlyFinding[]
  implementations: LocalOnlyImplementation[]
  exitCode: number
}

type LocalOnlyImplementation = {
  name: string
  file: string
  contractTest: string
}

const PACKAGES_DIR = 'packages'
const SOURCE_EXTENSION = /\.(ts|tsx)$/
const TEST_FILE = /\.test\.(ts|tsx)$/
const EXPORTED_NAME = /^export\s+(?:async\s+)?(?:const|function|class)\s+(\w+)/gm
const LOCAL_ONLY_NAME = /^(?:local|mock|fake|stub)[A-Z]\w*$/
const GUARD_DEFINITION = /\bexport\s+function\s+assertLocalOnly\b/
const GUARD_CALL = /\bassertLocalOnly\s*\(/
const APP_ENV_DECISION =
  /\b(?:NEXT_PUBLIC_ENV|ENV)\.(?:local|test|production)\b|\bprocess\.env\.APP_ENV\b/
const FAIL_OPEN = [
  /!\s*(?:NEXT_PUBLIC_ENV|ENV)\.production\b/,
  /\bAPP_ENV\s*!==?\s*['"]production['"]/,
  /['"]production['"]\s*!==?\s*[\w.]*APP_ENV\b/
]
const FAIL_OPEN_MESSAGE =
  '「production 以外なら許可」の fail-open 判定: local / test の allow-list で判定する'

function hasFailOpen(source: string) {
  return FAIL_OPEN.some((pattern) => {
    return pattern.test(source)
  })
}

// contract test が environment matrix を網羅していることを示す literal
const MATRIX = [
  { label: 'APP_ENV=local', pattern: /['"]local['"]/ },
  { label: 'APP_ENV=test', pattern: /['"]test['"]/ },
  { label: 'APP_ENV=production', pattern: /['"]production['"]/ },
  { label: 'APP_ENV 未設定', pattern: /\bundefined\b/ },
  { label: 'unknown APP_ENV', pattern: /['"]unknown['"]/ }
]

function sourceFiles(repoRoot: string) {
  const files: string[] = []
  const packagesPath = join(repoRoot, PACKAGES_DIR)
  if (!existsSync(packagesPath)) {
    return files
  }
  const pending = readdirSync(packagesPath, { withFileTypes: true })
    .filter((entry) => {
      return entry.isDirectory()
    })
    .flatMap((entry) => {
      return [join(packagesPath, entry.name, 'src'), join(packagesPath, entry.name, 'app')]
    })
  while (pending.length > 0) {
    const dir = pending.pop()
    if (dir === undefined || !existsSync(dir)) {
      continue
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') {
          pending.push(path)
        }
      } else if (SOURCE_EXTENSION.test(entry.name) && !TEST_FILE.test(entry.name)) {
        files.push(relative(repoRoot, path))
      }
    }
  }
  return files.sort()
}

export function checkLocalOnly(repoRoot: string): LocalOnlyResult {
  const findings: LocalOnlyFinding[] = []
  const implementations: LocalOnlyImplementation[] = []
  for (const file of sourceFiles(repoRoot)) {
    const source = readFileSync(join(repoRoot, file), 'utf8')
    if (GUARD_DEFINITION.test(source)) {
      if (hasFailOpen(source)) {
        findings.push({ file, message: FAIL_OPEN_MESSAGE })
      }
      if (!/\.local\b/.test(source) || !/\.test\b/.test(source)) {
        findings.push({
          file,
          message: 'guard は APP_ENV の local / test を allow-list で判定する'
        })
      }
      continue
    }

    const exportedNames = Array.from(source.matchAll(EXPORTED_NAME), (match) => {
      return match[1]
    }).filter((name) => {
      return name !== undefined
    })
    const names = exportedNames.filter((name) => {
      return LOCAL_ONLY_NAME.test(name)
    })
    const callsGuard = GUARD_CALL.test(source)
    if (names.length === 0 && !callsGuard) {
      continue
    }
    if (names.length === 0) {
      names.push(...exportedNames)
    }
    const name = names.join(', ') || file
    const contractTest = file.replace(SOURCE_EXTENSION, '.env.test.ts')
    for (const exportName of names.length > 0 ? names : [file]) {
      implementations.push({ name: exportName, file, contractTest })
    }
    if (!callsGuard) {
      findings.push({ file, message: `${name} が assertLocalOnly で APP_ENV を判定していない` })
    }
    if (hasFailOpen(source)) {
      findings.push({ file, message: FAIL_OPEN_MESSAGE })
    }
    if (APP_ENV_DECISION.test(source)) {
      findings.push({
        file,
        message: `${name} が APP_ENV を個別に判定している: 判定は assertLocalOnly に集約する`
      })
    }

    const testPath = join(repoRoot, contractTest)
    if (!existsSync(testPath)) {
      findings.push({
        file: contractTest,
        message: `${name} の environment matrix contract test が見つからない`
      })
      continue
    }
    const testSource = readFileSync(testPath, 'utf8')
    for (const exportName of names) {
      if (!testSource.includes(exportName)) {
        findings.push({
          file: contractTest,
          message: `contract test が ${exportName} を参照していない`
        })
      }
    }
    for (const { label, pattern } of MATRIX) {
      if (!pattern.test(testSource)) {
        findings.push({
          file: contractTest,
          message: `contract test の environment matrix に ${label} がない`
        })
      }
    }
  }
  return { findings, implementations, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printLocalOnlyFindings(result: LocalOnlyResult): void {
  for (const implementation of result.implementations) {
    console.log(
      `local-only: ${implementation.name} (${implementation.file}) -> ${implementation.contractTest}`
    )
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`local-only: findings ${result.findings.length}`)
}
