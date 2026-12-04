import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkCiTriggers, parseWorkflowTriggers } from './check-ci-triggers.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `ci-triggers-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const compliantPolicy = JSON.stringify({
  repoInputs: ['package.json', '.npmrc', 'policy/**'],
  packages: {
    shared: { deps: [], ciWorkflow: 'ci-shared.yml' },
    api: { deps: ['shared'], ciWorkflow: 'ci-api.yml' },
    bin: { deps: [], coveredBy: ['static-analysis.yml'] }
  }
})

const compliant = fixture('compliant', {
  'policy/ci-triggers.json': compliantPolicy,
  '.github/workflows/ci-shared.yml': [
    'on:',
    '  push:',
    '    branches: [ main ]',
    '    paths:',
    "      - '.github/workflows/ci-shared.yml'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    "      - '.npmrc'",
    "      - 'policy/**'",
    '  pull_request:',
    '    paths:',
    "      - '.github/workflows/ci-shared.yml'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    "      - '.npmrc'",
    "      - 'policy/**'",
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n'),
  '.github/workflows/ci-api.yml': [
    'on:',
    '  push:',
    '    branches: [ main ]',
    '    paths:',
    "      - '.github/workflows/ci-api.yml'",
    "      - 'packages/api/**'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    "      - '.npmrc'",
    "      - 'policy/**'",
    '  pull_request:',
    '    paths:',
    "      - '.github/workflows/ci-api.yml'",
    "      - 'packages/api/**'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    "      - '.npmrc'",
    "      - 'policy/**'",
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n'),
  '.github/workflows/static-analysis.yml': [
    'on:',
    '  push:',
    '    branches: [ main ]',
    '  pull_request:',
    'jobs:',
    '  bin-tests:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: npm run test -w bin'
  ].join('\n')
})

test('compliant: findings 0', () => {
  const result = checkCiTriggers(compliant)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

const asymmetric = fixture('asymmetric', {
  'policy/ci-triggers.json': JSON.stringify({
    repoInputs: ['package.json', 'package-lock.json', '.npmrc', 'policy/**'],
    packages: { api: { deps: ['shared'], ciWorkflow: 'ci-api.yml' } }
  }),
  '.github/workflows/ci-api.yml': [
    'on:',
    '  push:',
    '    branches: [ main ]',
    '    paths:',
    "      - 'packages/api/**'",
    "      - 'package.json'",
    "      - '.npmrc'",
    "      - 'policy/**'",
    '  pull_request:',
    '    paths:',
    "      - '.github/workflows/ci-api.yml'",
    "      - 'packages/api/**'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    "      - '.npmrc'",
    "      - 'policy/**'",
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n')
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
  'policy/ci-triggers.json': JSON.stringify({
    repoInputs: ['package.json'],
    packages: { api: { deps: ['shared'], ciWorkflow: 'ci-api.yml' } }
  }),
  '.github/workflows/ci-api.yml': [
    'on:',
    '  push:',
    '    branches: [ main ]',
    '    paths:',
    "      - '.github/workflows/ci-api.yml'",
    "      - 'packages/api/**'",
    "      - 'packages/shared/**'",
    "      - 'package.json'",
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest'
  ].join('\n')
})

test('pull_request trigger 欠落を検出', () => {
  const result = checkCiTriggers(missingPullTrigger)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /trigger 欠落/)
})

const missingCoveredBy = fixture('no-coveredby', {
  'policy/ci-triggers.json': JSON.stringify({
    repoInputs: [],
    packages: { bin: { deps: [], coveredBy: ['static-analysis.yml'] } }
  })
})

test('coveredBy workflow 欠落を検出 (二重報告しない)', () => {
  const result = checkCiTriggers(missingCoveredBy)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /coveredBy workflow が存在しない/)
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
