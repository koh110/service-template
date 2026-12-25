import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// local/test 専用 implementation の fail-closed policy checker(issue #46)。
// 基準: policy/local-only.json の catalog が local-only implementation の一覧の source of truth。
// - 登録された implementation は guard(assertLocalOnly)で判定し、個別に APP_ENV を判定しない
// - 登録された implementation は environment matrix(local / test / production / 未設定 / unknown)の
//   contract test を持つ
// - 命名規約(local* / mock* / fake* / stub*)に一致する export と assertLocalOnly の呼び出しは登録必須
// - guard と登録 implementation に「production 以外なら許可」という fail-open 判定を書かない
//   (logger の表示切替など security に関わらない production 判定は対象外)
// 実際に拒否されることは contract test(vitest)が保証し、この checker は catalog と配線の drift を検出する。
export type LocalOnlyFinding = {
  file: string
  message: string
}

export type LocalOnlyResult = {
  findings: LocalOnlyFinding[]
  exitCode: number
}

type LocalOnlyImplementation = {
  name: string
  file: string
  contractTest: string
}

type LocalOnlyPolicy = {
  guards: string[]
  implementations: LocalOnlyImplementation[]
}

const POLICY_FILE = 'policy/local-only.json'
const PACKAGES_DIR = 'packages'
const SOURCE_EXTENSION = /\.(ts|tsx)$/
const TEST_FILE = /\.test\.(ts|tsx)$/
const LOCAL_ONLY_EXPORT =
  /^export\s+(?:const|function|class)\s+((?:local|mock|fake|stub)[A-Z]\w*)/gm
const GUARD_CALL = /\bassertLocalOnly\(/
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

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      return typeof item === 'string'
    })
  )
}

function isImplementation(value: unknown): value is LocalOnlyImplementation {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    'file' in value &&
    'contractTest' in value &&
    typeof value.name === 'string' &&
    typeof value.file === 'string' &&
    typeof value.contractTest === 'string'
  )
}

function readPolicy(repoRoot: string): LocalOnlyPolicy | string {
  const policyPath = join(repoRoot, POLICY_FILE)
  if (!existsSync(policyPath)) {
    return 'local-only policy が見つからない'
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(policyPath, 'utf8'))
  } catch {
    return 'local-only policy が JSON として読めない'
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('guards' in parsed) ||
    !('implementations' in parsed) ||
    !isStringArray(parsed.guards) ||
    !Array.isArray(parsed.implementations) ||
    !parsed.implementations.every(isImplementation)
  ) {
    return 'local-only policy は guards(string[])と implementations({ name, file, contractTest }[])を持つ'
  }
  return { guards: parsed.guards, implementations: parsed.implementations }
}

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
    .map((entry) => {
      return join(packagesPath, entry.name, 'src')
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
  const policy = readPolicy(repoRoot)
  if (typeof policy === 'string') {
    findings.push({ file: POLICY_FILE, message: policy })
    return { findings, exitCode: 1 }
  }

  const registeredFiles = new Set(
    policy.implementations.map((implementation) => {
      return implementation.file
    })
  )
  const registeredNames = new Set(
    policy.implementations.map((implementation) => {
      return implementation.name
    })
  )

  // R1: guard は allow-list(local / test)で判定する
  for (const guard of policy.guards) {
    const guardPath = join(repoRoot, guard)
    if (!existsSync(guardPath)) {
      findings.push({ file: guard, message: 'guard file が見つからない' })
      continue
    }
    const source = readFileSync(guardPath, 'utf8')
    if (!/export\s+function\s+assertLocalOnly\b/.test(source)) {
      findings.push({ file: guard, message: 'guard が assertLocalOnly を export していない' })
    }
    if (hasFailOpen(source)) {
      findings.push({ file: guard, message: FAIL_OPEN_MESSAGE })
    }
    if (!/\.local\b/.test(source) || !/\.test\b/.test(source)) {
      findings.push({
        file: guard,
        message: 'guard は APP_ENV の local / test を allow-list で判定する'
      })
    }
  }

  // R2: 登録 implementation は guard を呼び、個別に APP_ENV を判定せず、matrix contract test を持つ
  for (const implementation of policy.implementations) {
    const implementationPath = join(repoRoot, implementation.file)
    if (!existsSync(implementationPath)) {
      findings.push({ file: implementation.file, message: 'implementation file が見つからない' })
    } else {
      const source = readFileSync(implementationPath, 'utf8')
      if (
        !new RegExp(`export\\s+(?:const|function|class)\\s+${implementation.name}\\b`).test(source)
      ) {
        findings.push({
          file: implementation.file,
          message: `${implementation.name} を export していない`
        })
      }
      if (!GUARD_CALL.test(source)) {
        findings.push({
          file: implementation.file,
          message: `${implementation.name} が assertLocalOnly で APP_ENV を判定していない`
        })
      }
      if (hasFailOpen(source)) {
        findings.push({ file: implementation.file, message: FAIL_OPEN_MESSAGE })
      }
      if (APP_ENV_DECISION.test(source)) {
        findings.push({
          file: implementation.file,
          message: `${implementation.name} が APP_ENV を個別に判定している: 判定は assertLocalOnly に集約する`
        })
      }
    }

    const testPath = join(repoRoot, implementation.contractTest)
    if (!existsSync(testPath)) {
      findings.push({
        file: implementation.contractTest,
        message: `${implementation.name} の environment matrix contract test が見つからない`
      })
      continue
    }
    const testSource = readFileSync(testPath, 'utf8')
    if (!testSource.includes(implementation.name)) {
      findings.push({
        file: implementation.contractTest,
        message: `contract test が ${implementation.name} を参照していない`
      })
    }
    for (const { label, pattern } of MATRIX) {
      if (!pattern.test(testSource)) {
        findings.push({
          file: implementation.contractTest,
          message: `contract test の environment matrix に ${label} がない`
        })
      }
    }
  }

  // R3: 未登録の local-only implementation を検出する
  const guards = new Set(policy.guards)
  for (const file of sourceFiles(repoRoot)) {
    if (guards.has(file) || registeredFiles.has(file)) {
      continue
    }
    const source = readFileSync(join(repoRoot, file), 'utf8')
    if (GUARD_CALL.test(source)) {
      findings.push({
        file,
        message: `assertLocalOnly を呼ぶ implementation が ${POLICY_FILE} に登録されていない`
      })
    }
    for (const match of source.matchAll(LOCAL_ONLY_EXPORT)) {
      const name = match[1]
      if (name !== undefined && !registeredNames.has(name)) {
        findings.push({
          file,
          message: `local-only 命名の export '${name}' が ${POLICY_FILE} に登録されていない`
        })
      }
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printLocalOnlyFindings(result: LocalOnlyResult): void {
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`local-only: findings ${result.findings.length}`)
}
