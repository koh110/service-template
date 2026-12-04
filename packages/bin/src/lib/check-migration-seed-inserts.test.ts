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

const MIGRATION = 'packages/shared/prisma/migrations/20260101000000_test/migration.sql'

test('seed INSERT が無い migration は findings 0', () => {
  const root = fixture('clean', {
    [MIGRATION]: [
      '-- CreateTable',
      'CREATE TABLE "User" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "email" TEXT NOT NULL);',
      'CREATE UNIQUE INDEX "User_email_key" ON "User"("email");'
    ].join('\n')
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
  assert.equal(result.exitCode, 0)
})

test('seed 用 INSERT を検出する(file・line を報告)', () => {
  const root = fixture('seed', {
    [MIGRATION]: [
      'CREATE TABLE "User" ("id" INTEGER PRIMARY KEY);',
      'INSERT INTO "User" (id) VALUES (1);'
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
    [MIGRATION]: 'insert into "User" (id) values (1);'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 1)
})

test('複数 line に split された INSERT は開始 line で報告する', () => {
  const root = fixture('split', {
    [MIGRATION]: 'INSERT INTO\n"User" (id) VALUES (1);'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0]?.line, 1)
})

test('comment 内の INSERT は検出しない', () => {
  const root = fixture('comment', {
    [MIGRATION]: '-- INSERT INTO "User" VALUES (1);\nSELECT 1; -- INSERT INTO "x" trailing'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
})

test('prisma redefinition の copy INSERT は除外する', () => {
  const root = fixture('redef', {
    [MIGRATION]: [
      'CREATE TABLE "new_User" ("id" INTEGER PRIMARY KEY, "email" TEXT NOT NULL);',
      'INSERT INTO "new_User" ("id", "email") SELECT "id", "email" FROM "User";',
      'DROP TABLE "User";',
      'ALTER TABLE "new_User" RENAME TO "User";'
    ].join('\n')
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
  assert.equal(result.exitCode, 0)
})

test('allow marker を含む file は skip する', () => {
  const root = fixture('allow', {
    [MIGRATION]:
      '-- seed-inserts-allow: 既存行への backfill (owner 承認済み)\nINSERT INTO "User" (id) VALUES (1);'
  })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
})

test('migrations 配下が無い repository は findings 0', () => {
  const root = fixture('nodir', { 'packages/shared/package.json': '{}' })
  const result = checkMigrationSeedInserts(root)
  assert.equal(result.findings.length, 0)
  assert.equal(result.exitCode, 0)
})
