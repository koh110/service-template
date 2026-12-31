import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

// package 内 layer / directory architecture の静的検査 (service-template issue #41)。
// package 間の dependency boundary は別 checker (issue #30) の責務であり、
// ここでは package 内の責務方向だけを見る。
//
// 検査内容:
//   1. packages/*/src/features/** : HTTP 非依存の domain logic の置き場所。
//      `hono` への import と `handlers` 配下への import を禁止する
//      (handler -> features の標準方向のみ許可)。
//   2. packages/*/src/app/** (.tsx) : Next.js App Router の component 配置。
//      予約ファイル(page/layout/route 等)以外は `_components` 配下に置く
//      (page 直下 `_components` = page 固有、app 直下 `_components` = 共有)。
//      `_lib` 等の非 component ファイル (.ts) は対象外。
// 検出時は exit 1 (warn フェーズでは CI 側の echo ガードで merge を止めない)。

export type LayerDirectoryFinding = { file: string; message: string }

const RESERVED_BASENAMES = new Set([
  'page',
  'layout',
  'default',
  'loading',
  'error',
  'not-found',
  'global-error',
  'template',
  'route'
])

function listFiles(dir: string, extensions: string[]): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...listFiles(abs, extensions))
    } else if (
      entry.isFile() &&
      extensions.some((ext) => {
        return entry.name.endsWith(ext)
      })
    ) {
      found.push(abs)
    }
  }
  return found
}

// import / export ... from 'specifier' と副作用 import の specifier を取り出す。
function importSpecifiers(content: string): string[] {
  const specifiers: string[] = []
  const re =
    /(?:^|\n)\s*(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g
  for (const match of content.matchAll(re)) {
    const specifier = match[1] ?? match[2]
    if (specifier !== undefined) {
      specifiers.push(specifier)
    }
  }
  return specifiers
}

function isHandlersSpecifier(sourceFile: string, specifier: string): boolean {
  if (!specifier.startsWith('.')) {
    return false
  }
  const resolved = join(dirname(sourceFile), specifier)
  const segments = resolved.split('/').filter((segment) => {
    return segment !== '.' && segment !== ''
  })
  return segments.includes('handlers')
}

function checkFeaturesFile(
  relPath: string,
  absPath: string,
  content: string,
  findings: LayerDirectoryFinding[]
): void {
  for (const specifier of importSpecifiers(content)) {
    if (specifier === 'hono' || specifier.startsWith('hono/') || specifier.startsWith('@hono/')) {
      findings.push({
        file: relPath,
        message: `features は HTTP framework に依存しない: '${specifier}' への import を禁止`
      })
    }
    if (isHandlersSpecifier(absPath, specifier)) {
      findings.push({
        file: relPath,
        message: `features は handlers に依存しない (handler -> features のみ): '${specifier}' への import を禁止`
      })
    }
  }
}

function checkAppComponent(relPath: string, findings: LayerDirectoryFinding[]): void {
  const baseName = relPath.split('/').pop() ?? relPath
  const nameWithoutExt = baseName.replace(/\.tsx$/, '')
  if (RESERVED_BASENAMES.has(nameWithoutExt)) {
    return
  }
  if (relPath.split('/').includes('_components')) {
    return
  }
  findings.push({
    file: relPath,
    message:
      'component は `_components` 配下に置く(page 固有は page 直下、共有は app 直下の `_components`)'
  })
}

export function checkLayerDirectory(repoRoot: string): {
  findings: LayerDirectoryFinding[]
  exitCode: number
} {
  const findings: LayerDirectoryFinding[] = []
  const packagesDir = join(repoRoot, 'packages')
  if (!existsSync(packagesDir)) {
    return { findings, exitCode: 0 }
  }
  for (const pkgEntry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!pkgEntry.isDirectory()) {
      continue
    }
    const pkgRel = join('packages', pkgEntry.name)
    const srcDir = join(repoRoot, pkgRel, 'src')
    if (!existsSync(srcDir)) {
      continue
    }
    const featuresDir = join(srcDir, 'features')
    if (existsSync(featuresDir)) {
      for (const abs of listFiles(featuresDir, ['.ts', '.tsx'])) {
        checkFeaturesFile(relative(repoRoot, abs), abs, readFileSync(abs, 'utf8'), findings)
      }
    }
    const appDir = join(srcDir, 'app')
    if (existsSync(appDir)) {
      for (const abs of listFiles(appDir, ['.tsx'])) {
        checkAppComponent(relative(repoRoot, abs), findings)
      }
    }
  }
  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printLayerDirectoryFindings(result: {
  findings: LayerDirectoryFinding[]
  exitCode: number
}): void {
  if (result.findings.length === 0) {
    console.log('layer directory: 検出なし')
    return
  }
  for (const finding of result.findings) {
    console.log(`[layer-directory] ${finding.file}: ${finding.message}`)
  }
  console.log(`layer directory: ${result.findings.length} 件の検出`)
}
