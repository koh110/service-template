import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

// package 境界・依存方向の filesystem checker(issue #30, warn フェーズ)。
// 依存方向: api / client / spa / task / bin ──→ shared のみ。
// shared は runtime package へ依存してはならない。shared の subpath import は
// packages/shared/package.json の exports に列挙された公開 entrypoint のみ許可し、
// generated 配下への direct import は他 package から禁止する。
// package 外への relative import(package root を超える `../`)も禁止する。
export type PackageBoundaryFinding = {
  file: string
  message: string
}

export type PackageBoundaryResult = {
  findings: PackageBoundaryFinding[]
  exitCode: number
}

const PACKAGES = ['api', 'bin', 'client', 'shared', 'spa', 'task'] as const
const SHARED_ALLOWED_SUBPATHS = new Set([
  '',
  '/src/index',
  '/src/api-client',
  '/src/db',
  '/src/migrate',
  '/src/schema',
  '/src/tables'
])
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])

function collectSourceFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'generated') {
      continue
    }
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectSourceFiles(full, out)
    } else if (
      entry.isFile() &&
      !EXCLUDED_BASENAMES.has(entry.name) &&
      SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))
    ) {
      out.push(full)
    }
  }
}

// 自 checker のテストは違反例を fixture 文字列として含むため除外する(check-suppressions と同方式)
const EXCLUDED_BASENAMES = new Set(['check-package-boundaries.test.ts'])

const SPECIFIER_PATTERN =
  /(?:from\s+|export\s+\*\s+from\s+|import\s*\(\s*|import\s+|require\s*\(\s*)['"]([^'"]+)['"]/g

export function checkPackageBoundaries(repoRoot: string): PackageBoundaryResult {
  const findings: PackageBoundaryFinding[] = []
  let scanned = 0

  for (const pkg of PACKAGES) {
    const pkgRoot = join(repoRoot, 'packages', pkg)
    const srcRoot = join(pkgRoot, 'src')
    if (!existsSync(srcRoot)) {
      continue
    }
    const files: string[] = []
    collectSourceFiles(srcRoot, files)
    for (const file of files) {
      scanned++
      const relFile = relative(repoRoot, file)
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(SPECIFIER_PATTERN)) {
        const specifier = match[1]
        if (specifier === undefined) {
          continue
        }
        if (specifier.startsWith('./') || specifier.startsWith('../')) {
          const resolved = resolve(dirname(file), specifier)
          if (!resolved.startsWith(resolve(pkgRoot) + '/') && resolved !== resolve(pkgRoot)) {
            findings.push({
              file: relFile,
              message: `relative import '${specifier}' が package root(packages/${pkg}/)外を指す: package 境界をまたいだ import は禁止`
            })
          }
          continue
        }
        if (specifier.startsWith('node:')) {
          continue
        }
        const slash = specifier.indexOf('/')
        const firstSegment = slash === -1 ? specifier : specifier.slice(0, slash)
        if (
          !PACKAGES.some((pkgName) => {
            return pkgName === firstSegment
          })
        ) {
          continue
        }
        if (firstSegment === pkg) {
          findings.push({
            file: relFile,
            message: `自 package への bare import '${specifier}' は禁止: 相対 import を使う`
          })
          continue
        }
        if (firstSegment !== 'shared') {
          findings.push({
            file: relFile,
            message: `package '${firstSegment}' への import '${specifier}' は禁止: 依存方向は api / client / spa / task / bin ──→ shared のみ(shared ──→ runtime package も禁止)`
          })
          continue
        }
        const subpath = slash === -1 ? '' : specifier.slice(slash)
        if (subpath.startsWith('/src/generated')) {
          findings.push({
            file: relFile,
            message: `generated code への direct import '${specifier}' は禁止: shared が提供する公開 entrypoint を経由する`
          })
          continue
        }
        if (!SHARED_ALLOWED_SUBPATHS.has(subpath)) {
          findings.push({
            file: relFile,
            message: `shared の公開 entrypoint 外の subpath '${specifier}' は禁止: packages/shared/package.json の exports に列挙された entrypoint のみ利用できる`
          })
        }
      }
    }
  }

  if (scanned === 0) {
    findings.push({
      file: 'packages/',
      message: '走査対象の source file が 0 件: packages/*/src が見つからない'
    })
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printPackageBoundaryFindings(result: {
  findings: PackageBoundaryFinding[]
  exitCode: number
}): void {
  if (result.findings.length === 0) {
    console.log('package boundaries: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`package boundaries: findings ${result.findings.length}`)
}
