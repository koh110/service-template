import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))

test('CI workflow invokes the canonical root npm run verify command', () => {
  const packageJson = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const workflow = readFileSync(join(repoRoot, '.github/workflows/static-analysis.yml'), 'utf8')

  assert.ok(packageJson.scripts?.verify, 'root package.json must define verify')
  assert.match(workflow, /npm run verify/)
})
