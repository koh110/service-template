import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const entrypoint = fileURLToPath(new URL('../index.ts', import.meta.url))

function runChecker(scripts: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'verify-wiring-'))
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts }))

    const result = spawnSync(
      process.execPath,
      ['--experimental-strip-types', entrypoint, 'check-verify-wiring'],
      { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 10_000 }
    )
    return { ...result, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function assertCheckerExited(result: ReturnType<typeof runChecker>): void {
  assert.equal(result.error, undefined, result.error?.message)
  assert.equal(result.signal, null, result.output)
  assert.notEqual(result.status, null, result.output)
}

test('verify wiring covers lint, custom lint tests, and every static-analysis script', () => {
  const result = runChecker({
    verify:
      'npm run verify:quality && npm run verify:warn && npm run static-analysis:verify-wiring',
    'verify:quality': 'npm run lint && npm run test-lint-rules && npm run verify:cycle',
    'verify:warn':
      'npm run static-analysis:knip || echo warning; npm run static-analysis:toolchain',
    'verify:cycle': 'npm run verify:quality',
    lint: 'vp lint .',
    'test-lint-rules': 'node lint-rules/run-tests.ts',
    'static-analysis:knip': 'npx knip',
    'static-analysis:toolchain': 'node packages/bin/src/index.ts check-toolchain',
    'static-analysis:verify-wiring': 'node packages/bin/src/index.ts check-verify-wiring'
  })

  assertCheckerExited(result)
  assert.equal(result.status, 0, result.output)
  assert.match(result.output, /verify wiring: findings 0/)
})

test('verify wiring rejects a missing verify entrypoint', () => {
  const result = runChecker({})

  assertCheckerExited(result)
  assert.notEqual(result.status, 0, result.output)
  assert.match(result.output, /root package.json must define verify/)
})

test('verify wiring reports static-analysis scripts and lint gates outside verify', () => {
  const result = runChecker({
    verify: 'npm run verify:quality && npm run static-analysis:verify-wiring',
    'verify:quality': 'npm run lint',
    lint: 'vp lint .',
    'test-lint-rules': 'node lint-rules/run-tests.ts',
    'static-analysis:verify-wiring': 'node packages/bin/src/index.ts check-verify-wiring',
    'static-analysis:orphan': 'node packages/bin/src/index.ts check-orphan'
  })

  assertCheckerExited(result)
  assert.notEqual(result.status, 0, result.output)
  assert.match(result.output, /not reachable from npm run verify: test-lint-rules/)
  assert.match(result.output, /not reachable from npm run verify: static-analysis:orphan/)
})
