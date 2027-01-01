import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// env 設定契約 checker (service-template issue #35)。
// source of truth は policy/env.json。env の metadata
// (required / secret / visibility: public | server-only / type / default) を
// 一箇所に集約し、以下を比較する:
//   1. packages/*/src 配下の `process.env.X` / destructuring 使用箇所と policy の整合
//      - 未宣言の env 参照は検出
//      - NEXT_PUBLIC_* は visibility: public で宣言されていること
//      - server-only / secret env を packages/client/src の config.server.ts 以外で
//        参照したら client bundle 到達リスクとして検出
//   2. リポジトリに存在する packages/*/.env.sample / .env.local.sample と policy の整合
//      - required env の sample 欠落を検出
//      - sample にだけある(未宣言)キーと、policy にだけある required キーを検出
//      - secret env に実値らしい値が sample に書かれていないか(値は出力しない)
//      sample ファイル自体が無い package はスキップする(.env.sample は多くが
//      gitignore 対象で、development-env が参照するテンプレートは local 生成のため)。
// 検出時は exit 1 (warn フェーズでは CI 側の echo ガードで merge を止めない)。

export type EnvContractFinding = { file: string; message: string }

export type EnvContractResult = {
  findings: EnvContractFinding[]
  exitCode: number
}

type EnvEntry = {
  name: string
  type?: string
  required?: boolean
  secret?: boolean
  visibility?: 'public' | 'server-only'
  default?: string | null
}

type Policy = { env: EnvEntry[] }

const POLICY_PATH = join('policy', 'env.json')
const SOURCE_DIRS = ['src', 'app']
// generated / dist は手で書いた source ではないため対象外
const SKIP_SEGMENTS = new Set(['generated', 'dist', 'node_modules'])
// client bundle に到達しうる参照として特別扱いする server 専用 config
const SERVER_ONLY_CONFIG = 'config.server.ts'

function listSourceFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) {
    return found
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_SEGMENTS.has(entry.name)) {
        listSourceFiles(abs, found)
      }
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
      found.push(abs)
    }
  }
  return found
}

// `process.env.X` と `const { X, Y } = process.env` の両形から env 名を抽出する。
export function extractEnvUsages(content: string): string[] {
  // コメント行の例示(process.env.X の字面)を検出しないよう、行コメントを除く
  const stripped = content
    .split('\n')
    .filter((line) => {
      return !line.trimStart().startsWith('//')
    })
    .join('\n')
  const names = new Set<string>()
  for (const match of stripped.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g)) {
    if (match[1] !== undefined) {
      names.add(match[1])
    }
  }
  for (const match of stripped.matchAll(/\{([^}]*)\}\s*=\s*process\.env\b/g)) {
    const body = match[1] ?? ''
    for (const part of body.split(',')) {
      const name = /^\s*([A-Z_][A-Z0-9_]*)/.exec(part)?.[1]
      if (name !== undefined) {
        names.add(name)
      }
    }
  }
  return [...names].sort()
}

function parseSampleKeys(content: string): Map<string, string> {
  const entries = new Map<string, string>()
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue
    }
    const eq = trimmed.indexOf('=')
    if (eq <= 0) {
      continue
    }
    entries.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim())
  }
  return entries
}

// placeholder とみなす値: 空、<...>、change-me / your-* / example 等の骨組み文字、
// または実値らしいエントロピー(16 文字以上、または英数字混在)が無い値。
// テンプレートのダミー語(英字のみ・短い)は実 secret とみなさない(warn フェーズ)。
// URL 型 secret は埋め込み password 部分だけを実値判定に使う
// (URL 全体は長くてもダミー語の password ならテンプレート扱い)。
function looksLikeRealValue(value: string): boolean {
  const urlMatch = /^[^:]+:\/\/[^:/@]+:([^@]+)@/.exec(value)
  const target = urlMatch?.[1] ?? value
  return target.length >= 16 || (/[A-Za-z]/.test(target) && /[0-9]/.test(target))
}

// placeholder とみなす値: 空、<...>、change-me / your-* / example 等の骨組み文字。
function isPlaceholderValue(value: string): boolean {
  if (value === '') {
    return true
  }
  const lower = value.toLowerCase()
  return (
    /^(<[^>]*>|\*\*\*+|x{3,}|\.{3,}|todo|tbd|change[-_ ]?me|your[-_ ]?.*|example.*|placeholder.*|dummy.*|test[-_ ]?.*)$/.test(
      lower
    ) ||
    lower.includes('change-me') ||
    lower.includes('example')
  )
}

function loadPolicy(repoRoot: string): Policy | null {
  const policyPath = join(repoRoot, POLICY_PATH)
  if (!existsSync(policyPath)) {
    return null
  }
  const parsed: Policy = JSON.parse(readFileSync(policyPath, 'utf8'))
  if (!Array.isArray(parsed.env)) {
    return null
  }
  return parsed
}

export function checkEnvContract(repoRoot: string): EnvContractResult {
  const findings: EnvContractFinding[] = []
  const policy = loadPolicy(repoRoot)
  if (policy === null) {
    findings.push({
      file: POLICY_PATH,
      message: 'policy/env.json が無い (env 設定契約の source of truth として定義すること)'
    })
    return { findings, exitCode: 1 }
  }
  const entries = new Map<string, EnvEntry>()
  for (const entry of policy.env ?? []) {
    if (typeof entry?.name === 'string') {
      entries.set(entry.name, entry)
    }
  }

  const packagesDir = join(repoRoot, 'packages')
  const sourceFiles: string[] = []
  if (existsSync(packagesDir)) {
    for (const pkgEntry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!pkgEntry.isDirectory()) {
        continue
      }
      for (const sub of SOURCE_DIRS) {
        sourceFiles.push(
          ...listSourceFiles(join(packagesDir, pkgEntry.name, sub)).map((abs) => {
            return abs.replace(`${repoRoot}/`, '')
          })
        )
      }
    }
  }
  sourceFiles.sort()

  // package ごとに実際に参照されている env 名(未使用 package の sample に
  // required 欠落を要求しないための根拠)。
  const usedByPackage = new Map<string, Set<string>>()
  for (const relPath of sourceFiles) {
    if (relPath.endsWith('.test.ts') || relPath.endsWith('.test.tsx')) {
      continue
    }
    const usages = extractEnvUsages(readFileSync(join(repoRoot, relPath), 'utf8'))
    const pkgName = relPath.split('/')[1] ?? ''
    const used = usedByPackage.get(pkgName) ?? new Set<string>()
    for (const name of usages) {
      used.add(name)
    }
    usedByPackage.set(pkgName, used)
    for (const name of usages) {
      const entry = entries.get(name)
      if (entry === undefined) {
        findings.push({
          file: relPath,
          message: `env '${name}' が policy/env.json に未宣言`
        })
        continue
      }
      if (name.startsWith('NEXT_PUBLIC_') && entry.visibility !== 'public') {
        findings.push({
          file: relPath,
          message: `NEXT_PUBLIC_ prefix の env '${name}' は visibility: public で宣言すること`
        })
      }
      if (
        relPath.startsWith(`packages/client/`) &&
        !relPath.endsWith(`/${SERVER_ONLY_CONFIG}`) &&
        (entry.visibility === 'server-only' || entry.secret === true)
      ) {
        findings.push({
          file: relPath,
          message: `server-only / secret env '${name}' を client 側から参照している (config.server.ts 経由にすること)`
        })
      }
    }
  }

  // .env.sample / .env.local.sample との整合(存在するファイルのみ)
  if (existsSync(packagesDir)) {
    for (const pkgEntry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!pkgEntry.isDirectory()) {
        continue
      }
      for (const sampleName of ['.env.sample', '.env.local.sample']) {
        const samplePath = join(packagesDir, pkgEntry.name, sampleName)
        if (!existsSync(samplePath)) {
          continue
        }
        const relPath = join('packages', pkgEntry.name, sampleName)
        const sampleEntries = parseSampleKeys(readFileSync(samplePath, 'utf8'))
        for (const [name, value] of sampleEntries) {
          const entry = entries.get(name)
          if (entry === undefined) {
            findings.push({
              file: relPath,
              message: `sample にある env '${name}' が policy/env.json に未宣言`
            })
            continue
          }
          if (entry.secret === true && !isPlaceholderValue(value) && looksLikeRealValue(value)) {
            findings.push({
              file: relPath,
              message: `secret env '${name}' に実値らしい値が sample に書かれている (placeholder にすること)`
            })
          }
        }
        const usedHere = usedByPackage.get(pkgEntry.name) ?? new Set<string>()
        for (const [name, entry] of entries) {
          if (entry.required === true && usedHere.has(name) && !sampleEntries.has(name)) {
            findings.push({
              file: relPath,
              message: `required env '${name}' が sample に無い`
            })
          }
        }
      }
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printEnvContractFindings(result: EnvContractResult): void {
  if (result.findings.length === 0) {
    console.log('env contract: findings なし')
    return
  }
  for (const finding of result.findings) {
    console.log(`- ${finding.file}: ${finding.message}`)
  }
}
