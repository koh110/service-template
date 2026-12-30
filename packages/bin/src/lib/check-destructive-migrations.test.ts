import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkDestructiveMigrations } from './check-destructive-migrations.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `destructive-migration-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const MIGRATION = 'packages/shared/drizzle/0001_test.sql'

test('非破壊 migration は findings 0', () => {
  const root = fixture('clean', {
    [MIGRATION]: [
      'CREATE TABLE "user" ("id" serial PRIMARY KEY NOT NULL, "email" text NOT NULL);--> statement-breakpoint',
      'CREATE UNIQUE INDEX "user_email_key" ON "user" ("email");',
      'ALTER TABLE "user" ADD COLUMN "name" text;',
      'ALTER TABLE "user" ADD COLUMN "age" integer NOT NULL DEFAULT 0;'
    ].join('\n')
  })
  const result = checkDestructiveMigrations(root)
  assert.equal(result.findings.length, 0)
  assert.equal(result.exitCode, 0)
})

test('DROP TABLE / DROP COLUMN を検出する', () => {
  const root = fixture('drop', {
    [MIGRATION]: 'DROP TABLE "legacy";\nALTER TABLE "user" DROP COLUMN "name";'
  })
  const result = checkDestructiveMigrations(root)
  assert.equal(result.findings.length, 2)
  assert.equal(result.exitCode, 1)
  assert.equal(result.findings[0]?.line, 1)
  assert.equal(result.findings[1]?.line, 2)
})

test('複数 line の statement は開始 line で報告する', () => {
  const root = fixture('split', {
    [MIGRATION]: 'ALTER TABLE "user"\n\tDROP COLUMN "name";'
  })
  const result = checkDestructiveMigrations(root)
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0]?.line, 1)
})

test('type 変更・SET NOT NULL・DEFAULT 無し NOT NULL 列追加を検出する', () => {
  const root = fixture('alter', {
    [MIGRATION]: [
      'ALTER TABLE "user" ALTER COLUMN "age" TYPE text;',
      'ALTER TABLE "user" ALTER COLUMN "name" SET NOT NULL;',
      'ALTER TABLE "user" ADD COLUMN "nickname" text NOT NULL;'
    ].join('\n')
  })
  const result = checkDestructiveMigrations(root)
  assert.equal(result.findings.length, 3)
})

test('TRUNCATE / DELETE / UPDATE を検出する', () => {
  const root = fixture('dml', {
    [MIGRATION]: 'TRUNCATE "session";\nDELETE FROM "session";\nUPDATE "user" SET "name" = \'x\';'
  })
  const result = checkDestructiveMigrations(root)
  assert.equal(result.findings.length, 3)
})

test('小文字表記も検出する', () => {
  const root = fixture('lower', { [MIGRATION]: 'drop table "legacy";' })
  assert.equal(checkDestructiveMigrations(root).findings.length, 1)
})

test('comment 内のキーワードは検出しない', () => {
  const root = fixture('comment', {
    [MIGRATION]: '-- DROP TABLE "legacy";\nCREATE TABLE "user" ("id" integer); -- TRUNCATE'
  })
  assert.equal(checkDestructiveMigrations(root).findings.length, 0)
})

test('allow marker を含む file は skip する', () => {
  const root = fixture('allow', {
    [MIGRATION]:
      '-- destructive-migration-allow: 旧 table の廃止 (owner 承認済み)\nDROP TABLE "legacy";'
  })
  assert.equal(checkDestructiveMigrations(root).findings.length, 0)
})

test('検査する migration が 1 件も無ければ失敗する', () => {
  const root = fixture('nodir', { 'packages/shared/package.json': '{}' })
  const result = checkDestructiveMigrations(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /見つかりません/)
  assert.equal(result.exitCode, 1)
})
