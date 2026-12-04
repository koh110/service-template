import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkCiTriggers, parseCiTriggersMeta, parseWorkflowTriggers } from './check-ci-triggers.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `ci-triggers-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const repoInputs = ['package.json', 'package-lock.json', '.npmrc', 'policy/**']

// 宣言と paths: を同一 file に持つ package CI workflow text を生成する。
// pushPaths / pullPaths を省略すると宣言 (self・deps・repoInputs) と完全一致する。
function ciWorkflowText(opts: {
  pkg: string
  deps: string[]
  pushPaths?: string[]
  pullPaths?: string[]
  repoInputs?: string[]
}): string {
  const inputs = opts.repoInputs ?? repoInputs
  const full = [
    `.github/workflows/ci-${opts.pkg}.yml`,
    `packages/${opts.pkg}/**`,
    ...opts.deps.map((dep) => {
      return `packages/${dep}/**`
    }),
    ...inputs
  ]
  const push = opts.pushPaths ?? full
  const pull = opts.pullPaths ?? full
  const list = (paths: string[]) => {
    return paths
      .map((p) => {
        return `      - '${p}'`
      })
      .join('\n')
  }
  return [
    `name: ci-${opts.pkg}`,
    'on:',
    '  push:',
    '    branches: [ main ]',
    '    paths:',
    list(push),
    '  pull_request:',
    '    paths:',
    list(pull),
    '',
    '# x-ci-triggers: ' +
      `package=${opts.pkg} deps=[${opts.deps.join(', ')}] repoInputs=[${inputs.join(', ')}]`,
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n')
}

function packageDir(pkg: string): Record<string, string> {
  return { [`packages/${pkg}/package.json`]: JSON.stringify({ name: pkg }) }
}

const compliant = fixture('compliant', {
  '.github/workflows/ci-shared.yml': ciWorkflowText({ pkg: 'shared', deps: [] }),
  '.github/workflows/ci-api.yml': ciWorkflowText({ pkg: 'api', deps: ['shared'] }),
  ...packageDir('shared'),
  ...packageDir('api')
})

test('compliant: findings 0', () => {
  const result = checkCiTriggers(compliant)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

const asymmetric = fixture('asymmetric', {
  '.github/workflows/ci-api.yml': ciWorkflowText({
    pkg: 'api',
    deps: ['shared'],
    pushPaths: ['packages/api/**', 'package.json', '.npmrc', 'policy/**'],
    pullPaths: [
      '.github/workflows/ci-api.yml',
      'packages/api/**',
      'packages/shared/**',
      'package.json',
      '.npmrc',
      'policy/**'
    ]
  }),
  ...packageDir('api')
})

test('path filter 欠落: push の self・依存・lockfile と pull の lockfile を検出', () => {
  const result = checkCiTriggers(asymmetric)
  assert.equal(result.findings.length, 4)
  assert.equal(result.exitCode, 1)
  const messages = result.findings.map((finding) => {
    return finding.message
  })
  assert.ok(
    messages.some((m) => {
      return m.includes('push') && m.includes('.github/workflows/ci-api.yml')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('push') && m.includes('packages/shared/**')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('push') && m.includes('package-lock.json')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('pull_request') && m.includes('package-lock.json')
    })
  )
})

const missingPullTrigger = fixture('no-pull', {
  '.github/workflows/ci-api.yml': [
    'on:',
    '  push:',
    '    branches: [ main ]',
    '    paths:',
    "      - '.github/workflows/ci-api.yml'",
    "      - 'packages/api/**'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    '',
    '# x-ci-triggers: package=api deps=[shared] repoInputs=[package.json]',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n'),
  ...packageDir('api')
})

test('pull_request trigger 欠落を検出', () => {
  const result = checkCiTriggers(missingPullTrigger)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /trigger 欠落/)
})

const undeclaredPackage = fixture('undeclared', {
  '.github/workflows/ci-api.yml': ciWorkflowText({ pkg: 'api', deps: [] }),
  ...packageDir('api'),
  ...packageDir('task')
})

test('package へ宣言 workflow が無いケースを検出', () => {
  const result = checkCiTriggers(undeclaredPackage)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /x-ci-triggers を宣言する workflow が無い: task/)
})

const duplicated = fixture('duplicated', {
  '.github/workflows/ci-api.yml': ciWorkflowText({ pkg: 'api', deps: [] }),
  '.github/workflows/ci-extra.yml': ciWorkflowText({ pkg: 'api', deps: [] }),
  ...packageDir('api')
})

test('同一 package の宣言重複を検出', () => {
  const result = checkCiTriggers(duplicated)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /宣言の重複: package api/)
})

const mismatchedInputs = fixture('mismatch', {
  '.github/workflows/ci-api.yml': ciWorkflowText({ pkg: 'api', deps: [] }),
  '.github/workflows/ci-shared.yml': ciWorkflowText({
    pkg: 'shared',
    deps: [],
    repoInputs: ['package.json']
  }),
  ...packageDir('api'),
  ...packageDir('shared')
})

test('workflow 間の repoInputs 不一致を検出', () => {
  const result = checkCiTriggers(mismatchedInputs)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /repoInputs 宣言不一致/)
})

const malformed = fixture('malformed', {
  '.github/workflows/ci-broken.yml': [
    'on:',
    '  push:',
    '    paths:',
    "      - 'packages/broken/**'",
    '  pull_request:',
    '',
    '# x-ci-triggers: package=broken deps=[]',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n')
})

test('不正な x-ci-triggers 宣言を検出', () => {
  const result = checkCiTriggers(malformed)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /宣言が不正/)
})

test('parseCiTriggersMeta: 単行 comment 宣言を解析する', () => {
  const parsed = parseCiTriggersMeta(
    [
      'on:',
      '  push:',
      '# x-ci-triggers: package=api deps=[shared] repoInputs=[package.json, .npmrc]',
      'jobs:'
    ].join('\n')
  )
  assert.deepEqual(parsed, { pkg: 'api', deps: ['shared'], repoInputs: ['package.json', '.npmrc'] })
  const noDeps = parseCiTriggersMeta(
    '# x-ci-triggers: package=bin deps=[] repoInputs=[package.json]'
  )
  assert.deepEqual(noDeps, { pkg: 'bin', deps: [], repoInputs: ['package.json'] })
  const malformed = parseCiTriggersMeta('# x-ci-triggers: package=bin deps=[]')
  assert.equal(malformed, null)
})

test('parseWorkflowTriggers: paths 無し trigger は常時実行 (null)、paths 付きは配列', () => {
  const parsed = parseWorkflowTriggers(
    [
      'on:',
      '  push:',
      '    branches: [ main ]',
      '    paths:',
      "      - 'a'",
      '  pull_request:',
      'jobs:',
      '  x:'
    ].join('\n')
  )
  assert.deepEqual(parsed.push?.paths, ['a'])
  assert.equal(parsed.pull_request?.paths, null)
})
