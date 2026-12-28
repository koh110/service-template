import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkMigrationSeedInserts } from './check-migration-seed-inserts.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `migration-seed-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const MIGRATION = 'packages/shared/drizzle/0001_test.sql'

test('seed INSERT が無い migration は findings 0', () => {
  const root = fixture('clean', {
    [MIGRATION]: [
      'CREATE TABLE "user" (',
      '\t"id" serial PRIMARY KEY NOT NULL,',
      '\t"email" text NOT NULL',
      ');',
      '--> statement-breakpoint',
      'CREATE UNIQUE INDEX "user_email_key" ON "user" USING btree ("email");'
    ].join('\n')
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
  assert.equal(result.exitCode, 0)
})

test('seed 用 INSERT を検出する(file・line を報告)', () => {
  const root = fixture('seed', {
    [MIGRATION]: [
      'CREATE TABLE "user" ("id" serial PRIMARY KEY NOT NULL);--> statement-breakpoint',
      'INSERT INTO "user" (id) VALUES (1);'
    ].join('\n')
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 1)
  assert.equal(result.exitCode, 1)
  const finding = result.findings[0]
  assert.equal(finding?.file, MIGRATION)
  assert.equal(finding?.line, 2)
})

test('小文字表記の insert into も検出する', () => {
  const root = fixture('lower', {
    [MIGRATION]: 'insert into "user" (id) values (1);'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 1)
})

test('複数 line に split された INSERT は開始 line で報告する', () => {
  const root = fixture('split', {
    [MIGRATION]: 'INSERT INTO\n"user" (id) VALUES (1);'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0]?.line, 1)
})

test('comment 内の INSERT は検出しない', () => {
  const root = fixture('comment', {
    [MIGRATION]: '-- INSERT INTO "user" VALUES (1);\nSELECT 1; -- INSERT INTO "x" trailing'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
})

test('別 table からの copy INSERT も、allow marker が無ければ検出する', () => {
  const root = fixture('copy', {
    [MIGRATION]: 'INSERT INTO "new_user" ("id") SELECT "id" FROM "user";'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 1)
  assert.equal(result.exitCode, 1)
})

test('allow marker を含む file は skip する', () => {
  const root = fixture('allow', {
    [MIGRATION]:
      '-- seed-inserts-allow: 既存行への backfill (owner 承認済み)\nINSERT INTO "user" (id) VALUES (1);'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
})

test('検査する migration が 1 件も無ければ失敗する', () => {
  const noDirectory = fixture('nodir', { 'packages/shared/package.json': '{}' })
  const noSql = fixture('nosql', { 'packages/shared/drizzle/meta/_journal.json': '{}' })
  for (const root of [noDirectory, noSql]) {
    const result = checkMigrationSeedInserts(root)
    assert.equal(result.findings.length, 1)
    assert.match(result.findings[0]?.message ?? '', /見つかりません/)
    assert.equal(result.exitCode, 1)
  }
})
