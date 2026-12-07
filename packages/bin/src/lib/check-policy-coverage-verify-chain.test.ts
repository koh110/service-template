import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const entrypoint = fileURLToPath(new URL('../index.ts', import.meta.url))

test('verifyから間接的に呼ばれるcheckerとlintを認識する', () => {
  const root = mkdtempSync(join(tmpdir(), 'policy-coverage-verify-chain-'))
  const files = {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run verify:checks',
        'verify:checks': 'npm run static-analysis:ci-triggers && npm run lint',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers',
        lint: 'vp lint .'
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
          id: 'CODE-001',
          title: 'no-foo lint policy',
          checker: 'lint:coding-style/no-foo'
        }
      ]
    }),
    'vite.config.ts': "export default { lint: { rules: { 'coding-style/no-foo': 'error' } } }\n",
    'lint-rules/coding-style.ts': "export default { rules: { 'no-foo': rule } }\n",
    'AGENTS.md':
      '- [CI-001] CI dependency triggers must stay aligned.\n- [CODE-001] Do not use foo.\n'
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
  assert.match(output, /policy coverage: findings 0/)
})
