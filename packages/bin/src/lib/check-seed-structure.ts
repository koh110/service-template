import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// seed factory の構造検査 (service-template issue #32)。
// 対象は packages/<pkg>/test/seeds/ 配下( directory が無い workspace はスキップ )。
// 検査内容:
//   1. barrel として index.ts が存在する
//   2. seed ファイル(<table>.ts)は default export を持たず、`export function` の factory を 1 つ以上持つ
//   3. factory の第 1 引数は `seed: Partial<typeof tables.<T>.$inferSelect>` である
//   4. 戻り値は `satisfies Omit<typeof tables.<T>.$inferSelect, 'id'>` を持ち、<T> は引数と一致する
//   5. seed ファイル名(<table>) は factory の <T> と一致する(table 1 つにつき 1 ファイル)
//   6. seed ファイルが export する factory 名は index.ts から re-export されている
//   7. test/seeds 配下以外の test 補助ファイルに factory pattern(export function + satisfies Omit<typeof tables.<T>.$inferSelect, ...>)
//      が現れたら配置違反として検出する
// 検出時は exit 1 (warn フェーズでは CI 側の continue-on-error / echo ガードで merge を止めない)。

export type SeedStructureFinding = { file: string; message: string }

type SeedFunctionInfo = {
  name: string
  // 引数仕様(第 1 引数 = seed: Partial<typeof tables.<T>.$inferSelect>)に違反していれば違反理由
  signatureViolation: string | null
  // 戻り値の satisfies 仕様(satisfies Omit<typeof tables.<T>.$inferSelect, 'id'>)に違反していれば違反理由
  satisfiesViolation: string | null
  table: string | null
}

const SEEDS_DIR = join('test', 'seeds')

function listTsFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...listTsFiles(abs))
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      found.push(abs)
    }
  }
  return found
}

// `export function name(<params>) {` 単位で factory の header を取り出し、
// 各 factory の body 区間(次の factory header まで)で satisfies を対応付ける。
function extractSeedFunctions(content: string): SeedFunctionInfo[] {
  const headerRe = /export function (\w+)\(([^)]*)\)\s*\{/g
  const infos: SeedFunctionInfo[] = []
  const headers: { name: string; params: string; bodyStart: number }[] = []
  for (const match of content.matchAll(headerRe)) {
    const name = match[1]
    const params = match[2]
    if (name === undefined || params === undefined) {
      continue
    }
    headers.push({ name, params, bodyStart: match.index + match[0].length })
  }
  const firstArgRe = /^\s*seed:\s*Partial<typeof tables\.([A-Za-z0-9_]+)\.\$inferSelect>/
  for (const header of headers) {
    const nextHeader = content.indexOf('export function', header.bodyStart)
    const body = content.slice(header.bodyStart, nextHeader < 0 ? content.length : nextHeader)
    const argMatch = firstArgRe.exec(header.params)
    const satisfiesMatch =
      /satisfies Omit<typeof tables\.([A-Za-z0-9_]+)\.\$inferSelect, 'id'>/.exec(body)
    let signatureViolation: string | null = null
    let satisfiesViolation: string | null = null
    if (argMatch === null) {
      signatureViolation =
        '第 1 引数が `seed: Partial<typeof tables.<T>.$inferSelect>` の形になっていない'
    }
    if (satisfiesMatch === null) {
      satisfiesViolation = "戻り値に `satisfies Omit<typeof tables.<T>.$inferSelect, 'id'>` が無い"
    } else if (argMatch !== null && satisfiesMatch[1] !== argMatch[1]) {
      satisfiesViolation = `satisfies の table '${satisfiesMatch[1]}' が引数の table '${argMatch[1]}' と不一致`
    }
    infos.push({
      name: header.name,
      signatureViolation,
      satisfiesViolation,
      table: argMatch?.[1] ?? satisfiesMatch?.[1] ?? null
    })
  }
  return infos
}

function checkSeedFile(
  relPath: string,
  content: string,
  findings: SeedStructureFinding[]
): SeedFunctionInfo[] {
  const baseName = relPath.split('/').pop() ?? relPath
  if (/export default/.test(content)) {
    findings.push({
      file: relPath,
      message: 'seed factory ファイルに default export を使わない(named export のみ)'
    })
  }
  const infos = extractSeedFunctions(content)
  if (infos.length === 0) {
    findings.push({
      file: relPath,
      message: 'seed factory(`export function`)が 1 つも見つからない'
    })
    return infos
  }
  for (const info of infos) {
    if (info.signatureViolation !== null) {
      findings.push({
        file: relPath,
        message: `factory '${info.name}': ${info.signatureViolation}`
      })
    }
    if (info.satisfiesViolation !== null) {
      findings.push({
        file: relPath,
        message: `factory '${info.name}': ${info.satisfiesViolation}`
      })
    }
    if (
      info.table !== null &&
      baseName.replace(/\.ts$/, '').toLowerCase() !== info.table.toLowerCase()
    ) {
      findings.push({
        file: relPath,
        message: `ファイル名 '${baseName}' が factory '${info.name}' の table '${info.table}' と不一致(test/seeds/<table>.ts 配置)`
      })
    }
  }
  return infos
}

export function checkSeedStructure(repoRoot: string): {
  findings: SeedStructureFinding[]
  exitCode: number
} {
  const findings: SeedStructureFinding[] = []
  const packagesDir = join(repoRoot, 'packages')
  if (!existsSync(packagesDir)) {
    return { findings, exitCode: 0 }
  }
  for (const pkgEntry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkgEntry.isDirectory()) {
      continue
    }
    const pkgRel = join('packages', pkgEntry.name)
    const testDir = join(repoRoot, pkgRel, 'test')
    if (!existsSync(testDir)) {
      continue
    }
    const seedsDir = join(testDir, 'seeds')
    const indexRel = join(pkgRel, SEEDS_DIR, 'index.ts')
    if (existsSync(seedsDir)) {
      const seedFiles = listTsFiles(seedsDir).filter((abs) => {
        return !abs.endsWith(`${SEEDS_DIR}/index.ts`)
      })
      if (!existsSync(join(seedsDir, 'index.ts'))) {
        findings.push({ file: indexRel, message: 'test/seeds/index.ts(barrel)が存在しない' })
      }
      const allExportedNames: string[] = []
      for (const abs of seedFiles) {
        const rel = join(pkgRel, SEEDS_DIR, abs.split(seedsDir + '/')[1] ?? '')
        const infos = checkSeedFile(rel, readFileSync(abs, 'utf8'), findings)
        allExportedNames.push(
          ...infos.map((info) => {
            return info.name
          })
        )
      }
      if (existsSync(join(seedsDir, 'index.ts'))) {
        const indexContent = readFileSync(join(seedsDir, 'index.ts'), 'utf8')
        if (/export default/.test(indexContent)) {
          findings.push({
            file: indexRel,
            message: 'index.ts に default export を使わない(re-export のみ)'
          })
        }
        if (/export function/.test(indexContent)) {
          findings.push({
            file: indexRel,
            message: 'index.ts には factory を定義しない(re-export だけを置く)'
          })
        }
        for (const name of allExportedNames) {
          const reexport = new RegExp(
            `export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'\\./[^']+\\.js'`
          )
          if (!reexport.test(indexContent)) {
            findings.push({
              file: indexRel,
              message: `factory '${name}' が index.ts から re-export されていない`
            })
          }
        }
      }
    }
    // 配置検査: test/seeds 配下以外の test 補助ファイルの factory pattern
    for (const abs of listTsFiles(testDir)) {
      const underSeeds =
        abs.slice(testDir.length).startsWith(`${'/seeds'}`) || abs.includes('/test/seeds/')
      if (underSeeds) {
        continue
      }
      const rel = join(pkgRel, abs.slice(repoRoot.length + pkgRel.length + 2))
      const content = readFileSync(abs, 'utf8')
      const misplaced = /export function (\w+)\(/.exec(content)
      if (misplaced !== null && /satisfies Omit<typeof tables\.\w+\.\$inferSelect/.test(content)) {
        findings.push({
          file: rel,
          message: `seed factory pattern(export function + satisfies Omit<typeof tables.<T>.$inferSelect, 'id'>)が test/seeds/ 以外('${rel}')に存在する`
        })
      }
    }
  }
  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printSeedStructureFindings(result: {
  findings: SeedStructureFinding[]
  exitCode: number
}): void {
  if (result.findings.length === 0) {
    console.log('seed structure: 検出なし')
    return
  }
  for (const finding of result.findings) {
    console.log(`[seed-structure] ${finding.file}: ${finding.message}`)
  }
  console.log(`seed structure: ${result.findings.length} 件の検出`)
}
