import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const entrypoint = fileURLToPath(new URL('../index.ts', import.meta.url))

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `policy-coverage-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

function runChecker(root: string) {
  return spawnSync(
    process.execPath,
    ['--experimental-strip-types', entrypoint, 'check-policy-coverage'],
    {
      cwd: root,
      encoding: 'utf8'
    }
  )
}

test('日本語の未登録normative ruleを検出する', () => {
  const root = fixture('unregistered-japanese', {
    'package.json': JSON.stringify({ scripts: {} }),
    'policy/catalog.json': JSON.stringify({ policies: [] }),
    'AGENTS.md': '- 変更前に必ず対象の回帰テストを追加する\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /AGENTS\.md:1/)
  assert.match(output, /policy ID|human-only/)
})

test('human-only annotationは直後のnormative ruleを免除する', () => {
  const root = fixture('human-only', {
    'package.json': JSON.stringify({ scripts: {} }),
    'policy/catalog.json': JSON.stringify({ policies: [] }),
    'AGENTS.md': '<!-- policy: human-only -->\n- 境界条件は必ず人間が判断する\n'
  })

  const result = runChecker(root)
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
})

test('日本語の禁止・しない・に限る表現を検出する', () => {
  const root = fixture('unregistered-japanese-variants', {
    'package.json': JSON.stringify({ scripts: {} }),
    'policy/catalog.json': JSON.stringify({ policies: [] }),
    'AGENTS.md': [
      '- runtime code で process.env を直接参照しない',
      '- release は CI 経由に限る',
      '- `any` の利用は禁止する'
    ].join('\n')
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.match(output, /AGENTS\.md:1/)
  assert.match(output, /AGENTS\.md:2/)
  assert.equal(result.status, 0, output)
  assert.match(output, /AGENTS\.md:3/)
  assert.match(output, /policy coverage: findings 3/)
})

test('agents内の英語must・never・required表現を検出する', () => {
  const root = fixture('unregistered-english', {
    'package.json': JSON.stringify({ scripts: {} }),
    'policy/catalog.json': JSON.stringify({ policies: [] }),
    'agents/rules.md': [
      '- New policies must be registered.',
      '- Never bypass the checker.',
      '- Required checks must pass.'
    ].join('\n')
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.match(output, /agents\/rules\.md:1/)
  assert.equal(result.status, 0, output)
  assert.match(output, /agents\/rules\.md:2/)
  assert.match(output, /agents\/rules\.md:3/)
  assert.match(output, /policy coverage: findings 3/)
})

test('catalogに登録されたpolicy IDはnormative ruleをカバーする', () => {
  const root = fixture('known-policy-id', {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run static-analysis:ci-triggers',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers'
      }
    }),
    'policy/catalog.json': JSON.stringify({
      policies: [
        {
          id: 'DB-001',
          title: 'Loop内のDB writeを避ける',
          checker: 'script:static-analysis:ci-triggers'
        }
      ]
    }),
    'AGENTS.md': '- [DB-001] Loop writes must be batched.\n'
  })

  const result = runChecker(root)
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
})

test('catalogに存在しないpolicy IDを検出する', () => {
  const root = fixture('unknown-policy-id', {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run static-analysis:ci-triggers',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers'
      }
    }),
    'policy/catalog.json': JSON.stringify({
      policies: [
        {
          id: 'DB-001',
          title: 'Loop内のDB writeを避ける',
          checker: 'script:static-analysis:ci-triggers'
        }
      ]
    }),
    'AGENTS.md': '- [DB-999] Loop writes must be batched.\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /unknown policy ID: DB-999/)
})

test('catalog checkerが存在しない参照を検出する', () => {
  const root = fixture('unknown-checker', {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run static-analysis:ghost',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers'
      }
    }),
    'policy/catalog.json': JSON.stringify({
      policies: [
        {
          id: 'DB-001',
          title: 'Loop内のDB writeを避ける',
          checker: 'script:static-analysis:ghost'
        }
      ]
    }),
    'AGENTS.md': '- [DB-001] Loop writes must be batched.\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /catalog checkerが存在しない: script:static-analysis:ghost/)
})

test('rootにある未登録のexecutable checkerを検出する', () => {
  const root = fixture('unregistered-executable-checker', {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run static-analysis:ci-triggers && npm run static-analysis:ghost',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers',
        'static-analysis:ghost': 'node packages/bin/src/index.ts check-ghost'
      }
    }),
    'policy/catalog.json': JSON.stringify({
      policies: [
        {
          id: 'CI-001',
          title: 'CI trigger整合性',
          checker: 'script:static-analysis:ci-triggers'
        }
      ]
    }),
    'AGENTS.md': '- [CI-001] CI dependency triggers must stay aligned.\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /executable checkerがcatalogに未登録: script:static-analysis:ghost/)
})

test('有効なcustom lint ruleの未登録を検出する', () => {
  const root = fixture('unregistered-lint-rule', {
    'package.json': JSON.stringify({
      scripts: { verify: 'npm run lint', lint: 'vp lint .' }
    }),
    'policy/catalog.json': JSON.stringify({ policies: [] }),
    'vite.config.ts': "export default { lint: { rules: { 'coding-style/no-foo': 'error' } } }\n",
    'lint-rules/coding-style.ts': "export default { rules: { 'no-foo': rule } }\n",
    'AGENTS.md': '# Repository policies\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /executable checkerがcatalogに未登録: lint:coding-style\/no-foo/)
})

test('catalog checkerはnpm run verifyから実行される必要がある', () => {
  const root = fixture('checker-not-in-verify', {
    'package.json': JSON.stringify({
      scripts: {
        verify: 'npm run lint',
        lint: 'vp lint .',
        'static-analysis:ci-triggers': 'node packages/bin/src/index.ts check-ci-triggers'
      }
    }),
    'policy/catalog.json': JSON.stringify({
      policies: [
        {
          id: 'CI-001',
          title: 'CI trigger整合性',
          checker: 'script:static-analysis:ci-triggers'
        }
      ]
    }),
    'AGENTS.md': '- [CI-001] CI dependency triggers must stay aligned.\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /verifyに含まれない: script:static-analysis:ci-triggers/)
})

test('catalogにあるがdocsから参照されないpolicyをorphanとして検出する', () => {
  const root = fixture('orphan-policy', {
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
        }
      ]
    }),
    'AGENTS.md': '# Repository policies\n',
    'agents/rules.md': '# Rules\n'
  })

  const result = runChecker(root)
  const output = `${result.stdout}${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.match(output, /orphan policy: CI-001/)
})

test('code fenceとinline codeに含まれるnormative語を無視する', () => {
  const root = fixture('code-examples', {
    'package.json': JSON.stringify({ scripts: {} }),
    'policy/catalog.json': JSON.stringify({ policies: [] }),
    'AGENTS.md': [
      '```md',
      '- This example must not become a policy.',
      '```',
      '- `must` is a token in the matcher.'
    ].join('\n')
  })

  const result = runChecker(root)
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
})
