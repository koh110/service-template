import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// migration SQL の seed 用 INSERT 検査(service-template issue #31)。
// `packages/shared/drizzle/` 配下の .sql を走査し、seed 用の `INSERT INTO` を検出する。
// seed 投入は seed script / data backfill path で行う
// (migration に seed を書くと migration 再適用や環境差分でデータが二重投入される)。
//
// 検出境界:
// - drizzle-kit は PostgreSQL の migration に INSERT を生成しないため、生成物向けの除外は無い。
//   手で書いた backfill を許可する場合は allow marker を置く(owner 判断)
// - 走査する .sql が 1 件も無い場合も失敗にする。migration の置き場所が変わったときに、
//   対象 0 件のまま成功し続けるのを防ぐため
// - CI は warn phase なので merge は止まらない
//   (error phase 転換は agents/static-analysis.md の方針に従い別 PR + owner 承認)
//
// line 単位検査: `INSERT INTO` は statement 開始 line で報告する(小文字表記も検出)。

const MIGRATIONS_DIR = join('packages', 'shared', 'drizzle')
const ALLOW_MARKER = 'seed-inserts-allow'
const INSERT_RE = /\bINSERT\s+INTO\b/i

export type MigrationSeedFinding = { file: string; line?: number; message: string }

export type MigrationSeedResult = {
  findings: MigrationSeedFinding[]
  exitCode: number
}

// line 末の `--` line comment と standalone comment line を落としてから判定する。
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

export function checkMigrationSeedInserts(rootDir: string): MigrationSeedResult {
  const findings: MigrationSeedFinding[] = []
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
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const code = stripLineComment(lines[i] ?? '')
      if (code.length === 0) {
        continue
      }
      if (INSERT_RE.test(code)) {
        findings.push({
          file: rel,
          line: i + 1,
          message:
            'migration SQL に seed 用 INSERT が検出されました。seed 投入は seed script / data backfill path で行ってください(issue #31)'
        })
      }
    }
  }
  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printMigrationSeedFindings(result: MigrationSeedResult): void {
  if (result.findings.length === 0) {
    console.log('migration seed inserts: findings 0')
    return
  }
  for (const finding of result.findings) {
    const location = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`
    console.log(`[migration-seed-inserts] ${location} ${finding.message}`)
  }
  console.log(`migration seed inserts: findings ${result.findings.length}`)
}
