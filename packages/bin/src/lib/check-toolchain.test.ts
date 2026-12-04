import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkToolchain } from './check-toolchain.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `toolchain-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const compliant = fixture('compliant', {
  'package.json': JSON.stringify({
    engines: { node: '26.x' },
    packageManager: 'npm@11.20.0'
  }),
  '.github/workflows/ci.yml': [
    'jobs:',
    '  test:',
    '    steps:',
    '      - uses: actions/setup-node@sha # v4.4.0',
    '        with:',
    '          node-version: 26.x',
    '      - uses: actions/setup-node@sha # v4.4.0',
    '        with:',
    '          node-version: ${{ matrix.node-version }}'
  ].join('\n'),
  'packages/api/Dockerfile':
    'FROM node:26.12.1 AS builder\nRUN true\nFROM node:26.12.1-alpine AS runner\n',
  'packages/api/package.json': JSON.stringify({
    devDependencies: { '@types/node': '^26.0.0', typescript: '^7.0.2' }
  }),
  'packages/spa/package.json': JSON.stringify({
    devDependencies: { '@types/node': '^26.9.0', typescript: '^7.1.0' }
  }),
  'package-lock.json': JSON.stringify({ name: 'fixture', lockfileVersion: 3 })
})

test('SOT と mirror が一致する構成では findings 0', () => {
  const result = checkToolchain(compliant)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

const drifted = fixture('drifted', {
  'package.json': JSON.stringify({
    engines: { node: '26.x' },
    packageManager: 'npm@11.20.0'
  }),
  '.node-version': '24.22.1\n',
  '.github/workflows/ci.yml': [
    'jobs:',
    '  test:',
    '    strategy:',
    '      matrix:',
    '        node-version: [24.x]',
    '    steps:',
    '      - uses: actions/setup-node@sha # v4.4.0',
    '        with:',
    '          node-version: ${{ matrix.node-version }}',
    '      - run: pnpm install'
  ].join('\n'),
  'packages/api/Dockerfile': 'FROM node:24.22.1 AS builder\nRUN yarn run build\n',
  'packages/api/package.json': JSON.stringify({
    devDependencies: { '@types/node': '^25.9.5', typescript: '^7.0.2' }
  }),
  'packages/spa/package.json': JSON.stringify({
    devDependencies: { typescript: '^6.0.3' }
  }),
  'package-lock.json': JSON.stringify({ name: 'fixture', lockfileVersion: 2 })
})

test('CI / Docker / .node-version / @types/node / TypeScript drift を検出する', () => {
  const result = checkToolchain(drifted)
  const messages = result.findings.map((f) => {
    return `${f.file}: ${f.message}`
  })
  assert.equal(result.findings.length, 8)
  assert.equal(result.exitCode, 1)
  assert.ok(
    messages.some((m) => {
      return m.includes('.node-version') && m.includes('24.22.1')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('.github/workflows/ci.yml:5') && m.includes('24.x')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('packages/api/Dockerfile:1') && m.includes('FROM node:24.22.1')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('@types/node major drift') && m.includes('^25.9.5')
    })
  )
  assert.ok(
    messages.some((m) => {
      return (
        m.includes('TypeScript major drift') &&
        m.includes('6') &&
        m.includes('packages/spa/package.json')
      )
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('lockfileVersion mismatch') && m.includes('lockfileVersion 3')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('.github/workflows/ci.yml:10') && m.includes('pnpm install')
    })
  )
  assert.ok(
    messages.some((m) => {
      return m.includes('packages/api/Dockerfile:2') && m.includes('yarn run')
    })
  )
})

const missingSot = fixture('missing-sot', {
  'package.json': JSON.stringify({ name: 'repo' })
})

test('source of truth 未定義自体を検出する', () => {
  const result = checkToolchain(missingSot)
  assert.equal(result.findings.length, 2)
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('engines.node')
    })
  )
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('packageManager')
    })
  )
})
