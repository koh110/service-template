import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// migration SQL の destructive 操作検査(service-template issue #31)。
// `packages/shared/drizzle/` 配下の .sql を走査し、既存データや schema を
// 破壊しうる操作を `requires-review` として報告する。
// 検出は CI の warn phase のみで merge は止めない(error 化は owner 承認)。
//
// 検出対象(statement 単位):
// - DROP TABLE / DROP COLUMN / DROP CONSTRAINT / DROP INDEX / TRUNCATE
// - ALTER COLUMN ... TYPE / SET DATA TYPE / SET NOT NULL
// - ADD COLUMN ... NOT NULL で DEFAULT を伴わないもの(既存行で失敗しうる)
// - DELETE FROM / UPDATE ... SET(migration 内の DML)
//
// 境界:
// - 正当な destructive 操作には file 内へ `-- destructive-migration-allow`
//   comment を置き file ごと skip する(owner 判断。seed checker と同方式)
// - 走査する .sql が 1 件も無い場合も失敗にする
// - comment 内のキーワードは検出しない(statement 構築時に落とす)

const MIGRATIONS_DIR = join('packages', 'shared', 'drizzle')
const ALLOW_MARKER = 'destructive-migration-allow'

const DESTRUCTIVE_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\bDROP\s+TABLE\b/i, label: 'DROP TABLE' },
  { re: /\bDROP\s+COLUMN\b/i, label: 'DROP COLUMN' },
  { re: /\bDROP\s+CONSTRAINT\b/i, label: 'DROP CONSTRAINT' },
  { re: /\bDROP\s+INDEX\b/i, label: 'DROP INDEX' },
  { re: /\bTRUNCATE\b/i, label: 'TRUNCATE' },
  { re: /\bALTER\s+COLUMN\b[^;]*\bTYPE\b/i, label: 'ALTER COLUMN ... TYPE' },
  { re: /\bSET\s+DATA\s+TYPE\b/i, label: 'SET DATA TYPE' },
  { re: /\bALTER\s+COLUMN\b[^;]*\bSET\s+NOT\s+NULL\b/i, label: 'SET NOT NULL' },
  { re: /\bDELETE\s+FROM\b/i, label: 'DELETE FROM' },
  { re: /\bUPDATE\b[^;]*\bSET\b/i, label: 'UPDATE ... SET' }
]

export type DestructiveMigrationFinding = {
  file: string
  line?: number
  message: string
}

export type DestructiveMigrationResult = {
  findings: DestructiveMigrationFinding[]
  exitCode: number
}

function stripLineComment(line: string): string {
  const cut = line.indexOf('--')
  return (cut >= 0 ? line.slice(0, cut) : line).trim()
}

function collectSqlFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const target = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...collectSqlFiles(target))
    } else if (entry.isFile() && entry.name.endsWith('.sql')) {
      found.push(target)
    }
  }
  return found.sort()
}

// `;` で終わる statement 単位に分割し、開始 line を保持する。
function splitStatements(text: string): { body: string; startLine: number }[] {
  const statements: { body: string; startLine: number }[] = []
  let buffer = ''
  let startLine = 1
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const code = stripLineComment(lines[i] ?? '')
    if (buffer.length === 0 && code.length === 0) {
      continue
    }
    if (buffer.length === 0) {
      startLine = i + 1
    }
    buffer += (buffer.length > 0 ? ' ' : '') + code
    if (buffer.includes(';')) {
      const [first, ...rest] = buffer.split(';')
      statements.push({ body: first ?? '', startLine })
      buffer = rest.join(';').trim()
      if (buffer.length > 0) {
        startLine = i + 1
      }
    }
  }
  if (buffer.trim().length > 0) {
    statements.push({ body: buffer, startLine })
  }
  return statements
}

function checkStatement(body: string): string | undefined {
  for (const { re, label } of DESTRUCTIVE_PATTERNS) {
    if (re.test(body)) {
      return label
    }
  }
  // ADD COLUMN ... NOT NULL で DEFAULT を伴わないもの(既存行で適用失敗しうる)
  if (
    /\bADD\s+COLUMN\b/i.test(body) &&
    /\bNOT\s+NULL\b/i.test(body) &&
    !/\bDEFAULT\b/i.test(body)
  ) {
    return 'ADD COLUMN ... NOT NULL (no DEFAULT)'
  }
  return undefined
}

export function checkDestructiveMigrations(rootDir: string): DestructiveMigrationResult {
  const findings: DestructiveMigrationFinding[] = []
  const migrationsDir = join(rootDir, MIGRATIONS_DIR)
  const sqlFiles = existsSync(migrationsDir) ? collectSqlFiles(migrationsDir) : []
  if (sqlFiles.length === 0) {
    findings.push({
      file: MIGRATIONS_DIR,
      message:
        '検査する migration(.sql)が見つかりません。migration の置き場所を変えた場合は、この検査の対象も直してください'
    })
  }
  for (const file of sqlFiles) {
    const text = readFileSync(file, 'utf8')
    if (text.includes(ALLOW_MARKER)) {
      continue
    }
    const rel = relative(rootDir, file)
    for (const statement of splitStatements(text)) {
      const label = checkStatement(statement.body)
      if (label !== undefined) {
        findings.push({
          file: rel,
          line: statement.startLine,
          message: `destructive migration を検出しました(${label}): review が必要です(issue #31)`
        })
      }
    }
  }
  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printDestructiveMigrationFindings(result: DestructiveMigrationResult): void {
  if (result.findings.length === 0) {
    console.log('destructive migrations: findings 0')
    return
  }
  for (const finding of result.findings) {
    const location = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`
    console.log(`[destructive-migrations] ${location} ${finding.message}`)
  }
  console.log(`destructive migrations: findings ${result.findings.length}`)
}
