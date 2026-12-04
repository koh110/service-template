import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkWorkspaceQuality } from './check-workspace-quality.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `workspace-quality-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const rootScripts = JSON.stringify({
  lint: 'npm run lint --workspaces --if-present',
  test: 'npm run test --workspaces --if-present'
})

const policy = JSON.stringify({
  workspaces: {
    api: { kind: 'runtime', required: ['lint', 'format-check', 'test', 'build'] },
    bin: { kind: 'tooling', required: ['lint', 'format-check', 'test', 'typecheck'] }
  }
})

const compliant = fixture('compliant', {
  'package.json': JSON.stringify({ workspaces: ['packages/*'], scripts: JSON.parse(rootScripts) }),
  'policy/workspace-quality.json': policy,
  'packages/api/package.json': JSON.stringify({
    scripts: {
      lint: 'oxlint .',
      'format-check': 'oxfmt --check .',
      test: 'node --test',
      build: 'tsc -p tsconfig.json'
    }
  }),
  'packages/bin/package.json': JSON.stringify({
    scripts: {
      lint: 'oxlint .',
      'format-check': 'oxfmt --check .',
      test: 'node --test',
      typecheck: 'tsc --noEmit'
    }
  }),
  '.github/workflows/ci-api.yml':
    'env:\n  WORKSPACE_NAME: api\njobs:\n  test:\n    steps:\n      - run: npm run test -w "$WORKSPACE_NAME"\n',
  '.github/workflows/static-analysis.yml':
    "on:\n  pull_request:\n    paths:\n      - 'packages/bin/**'\njobs:\n  toolchain:\n    steps:\n      - run: npm run test -w bin\n"
})

test('required script・CI coverage・root verify が揃う構成では findings 0', () => {
  const result = checkWorkspaceQuality(compliant)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

const broken = fixture('broken', {
  'package.json': JSON.stringify({ workspaces: ['packages/*'], scripts: JSON.parse(rootScripts) }),
  'policy/workspace-quality.json': JSON.stringify({
    workspaces: {
      api: { kind: 'runtime', required: ['lint', 'format-check', 'test', 'build'] },
      bin: { kind: 'tooling', required: ['lint', 'format-check', 'test', 'typecheck'] },
      ghost: { kind: 'runtime', required: ['lint'] }
    }
  }),
  // api: build 欠落
  'packages/api/package.json': JSON.stringify({
    scripts: { lint: 'oxlint .', 'format-check': 'oxfmt --check .', test: 'node --test' }
  }),
  // bin: test が no-op
  'packages/bin/package.json': JSON.stringify({
    scripts: {
      lint: 'oxlint .',
      'format-check': 'oxfmt --check .',
      test: 'echo skip',
      typecheck: 'tsc --noEmit'
    }
  }),
  // docs: policy 未宣言・CI coverage なし
  'packages/docs/package.json': JSON.stringify({ scripts: { lint: 'oxlint .' } }),
  // api は WORKSPACE_NAME 参照で covered。bin は -w bin 参照。docs は参照なし
  '.github/workflows/ci-api.yml': 'env:\n  WORKSPACE_NAME: api\n',
  '.github/workflows/static-analysis.yml':
    'jobs:\n  toolchain:\n    steps:\n      - run: npm run test -w bin\n'
})

test('required 欠落・no-op・policy ズレ・CI coverage 欠落を検出する', () => {
  const result = checkWorkspaceQuality(broken)
  const messages = result.findings.map((f) => {
    return `${f.file}: ${f.message}`
  })
  assert.equal(result.findings.length, 5)
  assert.equal(result.exitCode, 1)
  assert.ok(
    messages.some((m) => {
      return (
        m.includes('required quality script 欠落: build') && m.includes('packages/api/package.json')
      )
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('no-op: test = "echo skip"')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('ghost') && m.includes('workspace が存在しない')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('policy 未宣言: docs')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('CI coverage なし: workspace docs')
    })
  )
})

const missingPolicy = fixture('missing-policy', {
  'package.json': JSON.stringify({ workspaces: ['packages/*'], scripts: JSON.parse(rootScripts) }),
  'packages/api/package.json': JSON.stringify({ scripts: { lint: 'oxlint .' } })
})

test('policy ファイル欠落を検出する', () => {
  const result = checkWorkspaceQuality(missingPolicy)
  assert.equal(result.findings.length, 1)
  assert.ok(result.findings[0]?.message.includes('workspace quality policy が未作成'))
})

const noWorkspacesGate = fixture('no-workspaces-gate', {
  'package.json': JSON.stringify({
    workspaces: ['packages/*'],
    scripts: { lint: 'npm run lint -w api', test: 'npm run test -w api' }
  }),
  'policy/workspace-quality.json': policy,
  'packages/api/package.json': JSON.stringify({
    scripts: {
      lint: 'oxlint .',
      'format-check': 'oxfmt --check .',
      test: 'node --test',
      build: 'tsc -p tsconfig.json'
    }
  }),
  'packages/bin/package.json': JSON.stringify({
    scripts: {
      lint: 'oxlint .',
      'format-check': 'oxfmt --check .',
      test: 'node --test',
      typecheck: 'tsc --noEmit'
    }
  }),
  '.github/workflows/ci-api.yml': 'env:\n  WORKSPACE_NAME: api\n',
  '.github/workflows/static-analysis.yml':
    "on:\n  pull_request:\n    paths:\n      - 'packages/bin/**'\n"
})

test('root verify が --workspaces で全 workspace を実行しない構成を検出する', () => {
  const result = checkWorkspaceQuality(noWorkspacesGate)
  const messages = result.findings.map((f) => {
    return `${f.file}: ${f.message}`
  })
  assert.equal(result.findings.length, 2)
  assert.ok(
    messages.some((m) => {
      return m.includes('root verify の lint が --workspaces')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('root verify の test が --workspaces')
    })
  )
})
