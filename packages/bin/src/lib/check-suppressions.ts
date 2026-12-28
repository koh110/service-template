import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// suppression 監査 checker(issue #47)。
// 方針: 抑制は「line scope + rule 名 + 理由」を基本形とし、file scope・rule 名
// 欠落・@ts-ignore・理由なき @ts-expect-error を findings として報告する。
// 生成物(src/generated、tsp-output、.next、.react-router)は対象外(生成 tool 側の出力のため)。
// knip.jsonc / .gitleaks.toml の ignore・allowlist は理由コメント必須(agents/static-analysis.md)。
export type SuppressionFinding = {
  file: string
  line: number
  message: string
}

export type SuppressionResult = {
  findings: SuppressionFinding[]
  inventory: Record<string, number>
  exitCode: number
}

const SCAN_ROOTS = ['packages', 'lint-rules', 'scripts'] as const
const EXCLUDED_SEGMENTS = [
  'node_modules',
  'dist',
  'generated',
  'tsp-output',
  '.next',
  '.react-router'
] as const
// この checker 自身の source には検出 token の sample 文字列が含まれるため scan 対象外にする
const EXCLUDED_BASENAMES: string[] = ['check-suppressions.ts', 'check-suppressions.test.ts']
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.mts'] as const

function collectSourceFiles(repoRoot: string, relDir: string, acc: string[]): void {
  const absDir = join(repoRoot, relDir)
  if (!existsSync(absDir)) {
    return
  }
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const relPath = `${relDir}/${entry.name}`
    if (
      EXCLUDED_SEGMENTS.some((segment) => {
        return relPath.split('/').includes(segment)
      })
    ) {
      continue
    }
    if (entry.isDirectory()) {
      collectSourceFiles(repoRoot, relPath, acc)
    } else if (
      entry.isFile() &&
      SOURCE_EXTENSIONS.some((ext) => {
        return entry.name.endsWith(ext)
      }) &&
      !EXCLUDED_BASENAMES.includes(entry.name)
    ) {
      acc.push(relPath)
    }
  }
}

function checkSourceFile(relPath: string, source: string, findings: SuppressionFinding[]): void {
  const lines = source.split('\n')
  lines.forEach((line, index) => {
    const lineNo = index + 1
    // file scope suppression(eslint-disable / oxlint-disable と -next-line/-line の区別)
    const disableMatch = line.match(/(?:eslint|oxlint)-disable(?!-next-line|-line|-block)/)
    if (disableMatch !== null) {
      findings.push({
        file: relPath,
        line: lineNo,
        message: 'file scope の lint suppression: oxlint-disable-next-line + rule 名へ縮小する'
      })
    }
    // line scope でも rule 名欠落は findings
    const lineScoped = line.match(/(?:eslint|oxlint)-disable(?:-next-line|-line)([^\n]*)/)
    if (lineScoped !== null && lineScoped[1] !== undefined) {
      const rest = lineScoped[1].replace(/^\s*--.*$/, '').trim()
      if (rest === '') {
        findings.push({
          file: relPath,
          line: lineNo,
          message: 'lint suppression に rule 名が指定されていない'
        })
      }
    }
    if (line.includes('@ts-ignore')) {
      findings.push({
        file: relPath,
        line: lineNo,
        message: '@ts-ignore は禁止: 理由付き @ts-expect-error を使う'
      })
    }
    if (/@ts-expect-error\s*$/.test(line)) {
      findings.push({
        file: relPath,
        line: lineNo,
        message: '@ts-expect-error に理由コメントがない'
      })
    }
  })
}

// knip.jsonc の ignore 系配下: 各 entry 行は同一行か直前 line に理由 comment を要求する。
function checkKnipConfig(repoRoot: string, findings: SuppressionFinding[]): number {
  const relPath = 'knip.jsonc'
  if (!existsSync(join(repoRoot, relPath))) {
    return 0
  }
  const lines = readFileSync(join(repoRoot, relPath), 'utf-8').split('\n')
  let inIgnoreSection = false
  let entryCount = 0
  const hasReason = (line: string, index: number): boolean => {
    if (line.includes('//')) {
      return true
    }
    const prevLine = index > 0 ? (lines[index - 1] ?? '') : ''
    return prevLine.trim().startsWith('//')
  }
  lines.forEach((line, index) => {
    const lineNo = index + 1
    const sectionStart = line.match(/^\s*"ignore[^"]*":\s*[\[{]/)
    if (sectionStart !== null) {
      inIgnoreSection = true
      // 直後に [ や { を伴う entry のみ評価する(section 名自体は entry ではない)
      const inlineEntry = line.match(/[\[{]\s*"[^"]+"\s*[:,]/)
      if (inlineEntry !== null && !line.includes('//')) {
        findings.push({
          file: relPath,
          line: lineNo,
          message: 'knip ignore entry に理由 comment がない'
        })
      }
      return
    }
    if (!inIgnoreSection) {
      return
    }
    // 配下では " で始まる行を entry(key 指定を含む)として扱う
    if (/^\s*"/.test(line)) {
      entryCount += 1
      if (!hasReason(line, index)) {
        findings.push({
          file: relPath,
          line: lineNo,
          message: 'knip ignore entry に理由 comment がない(直前 line か同一行に必須)'
        })
      }
      return
    }
    if (/^\s*[\]}]/.test(line)) {
      inIgnoreSection = false
    }
  })
  return entryCount
}

// .gitleaks.toml: [allowlist] の paths/regexes entry 行は # comment を要求する。
function checkGitleaksConfig(repoRoot: string, findings: SuppressionFinding[]): number {
  const relPath = '.gitleaks.toml'
  const absPath = join(repoRoot, relPath)
  if (!existsSync(absPath)) {
    return 0
  }
  const lines = readFileSync(absPath, 'utf-8').split('\n')
  let inAllowlist = false
  let entryCount = 0
  lines.forEach((line, index) => {
    const lineNo = index + 1
    if (/^\s*\[allowlist\]\s*$/.test(line)) {
      inAllowlist = true
      return
    }
    if (/^\s*\[/.test(line)) {
      inAllowlist = false
      return
    }
    if (!inAllowlist) {
      return
    }
    const entry = line.match(/^\s*"[^"]+"\s*,?\s*$/)
    if (entry !== null) {
      entryCount += 1
      const prevLine = index > 0 ? (lines[index - 1] ?? '') : ''
      const hasComment = line.includes('#') || prevLine.trim().startsWith('#')
      if (!hasComment) {
        findings.push({
          file: relPath,
          line: lineNo,
          message: 'gitleaks allowlist entry に理由 comment がない'
        })
      }
    }
  })
  return entryCount
}

export function checkSuppressions(repoRoot: string): SuppressionResult {
  const findings: SuppressionFinding[] = []
  const files: string[] = []
  for (const root of SCAN_ROOTS) {
    collectSourceFiles(repoRoot, root, files)
  }
  for (const relPath of files) {
    checkSourceFile(relPath, readFileSync(join(repoRoot, relPath), 'utf-8'), findings)
  }

  const inventory: Record<string, number> = {
    'source files scanned': files.length
  }
  for (const relPath of files) {
    const content = readFileSync(join(repoRoot, relPath), 'utf-8')
    const nextLine = content.match(/(?:eslint|oxlint)-disable-next-line\s+\S/g)
    if (nextLine !== null) {
      inventory['lint-disable-next-line(rule名付き)'] =
        (inventory['lint-disable-next-line(rule名付き)'] ?? 0) + nextLine.length
    }
    const expectError = content.match(/@ts-expect-error\s+\S/g)
    if (expectError !== null) {
      inventory['ts-expect-error(理由付き)'] =
        (inventory['ts-expect-error(理由付き)'] ?? 0) + expectError.length
    }
  }
  inventory['knip ignore entries'] = checkKnipConfig(repoRoot, findings)
  inventory['gitleaks allowlist entries'] = checkGitleaksConfig(repoRoot, findings)

  return { findings, inventory, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printSuppressionFindings(result: {
  findings: SuppressionFinding[]
  inventory: Record<string, number>
  exitCode: number
}): void {
  for (const [name, count] of Object.entries(result.inventory)) {
    console.log(`inventory ${name}: ${count}`)
  }
  if (result.findings.length === 0) {
    console.log('suppressions: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}:${finding.line}: ${finding.message}`)
  }
  console.log(`suppressions: findings ${result.findings.length}`)
}
