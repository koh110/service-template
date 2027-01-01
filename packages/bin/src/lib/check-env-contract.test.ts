import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkEnvContract } from './check-env-contract.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `env-contract-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const policy = JSON.stringify({
  env: [
    { name: 'APP_ENV', type: 'enum', required: false, secret: false, visibility: 'public' },
    { name: 'DATABASE_URL', type: 'url', required: true, secret: true, visibility: 'server-only' },
    { name: 'API_URI', type: 'url', required: false, secret: false, visibility: 'server-only' }
  ]
})

test('compliant: policy と使用箇所・sample が一致すれば検出なし', () => {
  const root = fixture('compliant', {
    'policy/env.json': policy,
    'packages/api/src/config.ts':
      "export const DB = process.env.DATABASE_URL\nconst { API_URI } = process.env\n",
    'packages/client/src/config.ts': "export const env = process.env.APP_ENV\n",
    'packages/client/src/config.server.ts': "export const uri = process.env.API_URI\n",
    'packages/api/.env.sample': 'DATABASE_URL=postgresql://user:change-me@localhost/db\n'
  })
  const result = checkEnvContract(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('policy/env.json が無い場合は検出', () => {
  const root = fixture('nopolicy', {
    'packages/api/src/config.ts': 'export const DB = process.env.DATABASE_URL\n'
  })
  const result = checkEnvContract(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /policy\/env\.json/)
  assert.equal(result.exitCode, 1)
})

test('未宣言の env 参照は検出', () => {
  const root = fixture('undeclared', {
    'policy/env.json': policy,
    'packages/api/src/config.ts': 'export const X = process.env.UNDECLARED_VAR\n'
  })
  const result = checkEnvContract(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /UNDECLARED_VAR.*未宣言/)
})

test('client 側からの server-only / secret 参照は検出', () => {
  const root = fixture('client-secret', {
    'policy/env.json': policy,
    'packages/client/src/app/page.tsx': 'export const db = process.env.DATABASE_URL\n'
  })
  const result = checkEnvContract(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /DATABASE_URL/)
})

test('required env の sample 欠落は検出', () => {
  const root = fixture('missing-required', {
    'policy/env.json': policy,
    'packages/api/src/config.ts': 'export const DB = process.env.DATABASE_URL\n',
    'packages/api/.env.sample': 'API_URI=http://localhost:8000\n'
  })
  const result = checkEnvContract(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /DATABASE_URL.*sample に無い/)
})

test('secret env に実値らしい値の sample は検出(値は出力しない)', () => {
  const root = fixture('secret-value', {
    'policy/env.json': policy,
    'packages/api/.env.sample': 'DATABASE_URL=postgresql://realuser:realpass123@db/prod\n'
  })
  const result = checkEnvContract(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /DATABASE_URL/)
  assert.ok(!JSON.stringify(result.findings).includes('realpass123'))
})

test('sample にだけあるキーは検出', () => {
  const root = fixture('extra-sample', {
    'policy/env.json': policy,
    'packages/api/.env.sample': 'DATABASE_URL=\nEXTRA_KEY=1\n'
  })
  const result = checkEnvContract(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /EXTRA_KEY.*未宣言/)
})

test('test ファイルと generated 配下は対象外', () => {
  const root = fixture('skipped', {
    'policy/env.json': policy,
    'packages/api/src/config.test.ts': 'export const x = process.env.UNDECLARED\n',
    'packages/api/src/generated/client.ts': 'export const x = process.env.UNDECLARED\n'
  })
  const result = checkEnvContract(root)
  assert.deepEqual(result.findings, [])
})
