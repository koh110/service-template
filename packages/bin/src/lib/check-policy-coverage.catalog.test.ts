import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const entrypoint = fileURLToPath(new URL('../index.ts', import.meta.url))

test('catalog内の重複policy IDを検出する', () => {
  const root = mkdtempSync(join(tmpdir(), 'policy-coverage-duplicate-policy-id-'))
  const files = {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run static-analysis:ci-triggers',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers'
      }
    }),
    'policy/catalog.json': JSON.stringify({
      policies: [
        {
          id: 'CI-001',
          title: 'CI trigger整合性',
          checker: 'script:static-analysis:ci-triggers'
        },
        {
          id: 'CI-001',
          title: 'Duplicate CI policy',
          checker: 'script:static-analysis:ci-triggers'
        }
      ]
    }),
    'AGENTS.md': '- [CI-001] CI dependency triggers must stay aligned.\n'
  }

  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }

  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', entrypoint, 'check-policy-coverage'],
    { cwd: root, encoding: 'utf8' }
  )
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /duplicate policy ID: CI-001/)
})
