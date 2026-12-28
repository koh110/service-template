import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkSuppressions } from './check-suppressions.ts'

function fixtureRepo(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), 'suppressions-check-'))
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(repo, relPath)
    mkdirSync(join(absPath, '..'), { recursive: true })
    writeFileSync(absPath, content)
  }
  return repo
}

function messages(result: { findings: { message: string }[] }): string[] {
  return result.findings.map((finding) => {
    return finding.message
  })
}

test('line scope + rule 名 + 理由付き suppression は findings 0', () => {
  const repo = fixtureRepo({
    'packages/bin/src/ok.ts': [
      'export function ok(value: number): number {',
      '  // oxlint-disable-next-line no-magic-numbers 境界値デモのため',
      '  return value + 42',
      '}',
      '// @ts-expect-error fixture で unknown 型を渡す',
      'export const bad = ((): unknown => 1)()',
      ''
    ].join('\n')
  })
  try {
    const result = checkSuppressions(repo)
    assert.deepEqual(result.findings, [])
    assert.equal(result.inventory['lint-disable-next-line(rule名付き)'], 1)
    assert.equal(result.inventory['ts-expect-error(理由付き)'], 1)
    assert.equal(result.exitCode, 0)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('file scope suppression と rule 名欠落を検出する', () => {
  const repo = fixtureRepo({
    'packages/bin/src/bad.ts': [
      '/* eslint-disable */',
      '// oxlint-disable-next-line',
      'export const value = 1',
      ''
    ].join('\n')
  })
  try {
    const result = checkSuppressions(repo)
    assert.deepEqual(messages(result), [
      'file scope の lint suppression: oxlint-disable-next-line + rule 名へ縮小する',
      'lint suppression に rule 名が指定されていない'
    ])
    assert.deepEqual(
      result.findings.map((finding) => {
        return finding.line
      }),
      [1, 2]
    )
    assert.equal(result.exitCode, 1)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('@ts-ignore と 理由なき @ts-expect-error を検出する', () => {
  const repo = fixtureRepo({
    'packages/bin/src/types.ts': [
      '// @ts-ignore',
      'export const a = 1',
      '// @ts-expect-error',
      'export const b = 2',
      ''
    ].join('\n')
  })
  try {
    const result = checkSuppressions(repo)
    assert.deepEqual(
      result.findings.map((finding) => {
        return { line: finding.line, hasIgnore: finding.message.includes('@ts-ignore') }
      }),
      [
        { line: 1, hasIgnore: true },
        { line: 3, hasIgnore: false }
      ]
    )
    assert.equal(result.exitCode, 1)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('生成物 directory と checker 自身は scan から除外する', () => {
  const repo = fixtureRepo({
    'packages/api/src/generated/client.js': [
      '/* eslint-disable */',
      '// @ts-ignore',
      'export const x = 1',
      ''
    ].join('\n'),
    'packages/bin/src/lib/check-suppressions.ts': ['// @ts-ignore', 'export const y = 1', ''].join(
      '\n'
    )
  })
  try {
    const result = checkSuppressions(repo)
    assert.deepEqual(result.findings, [])
    assert.equal(result.inventory['source files scanned'], 0)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('build が作る .next と .react-router は除外し、同じ package の source は検出する', () => {
  const generated = ['/* eslint-disable */', '// @ts-ignore', 'export const x = 1', ''].join('\n')
  const repo = fixtureRepo({
    'packages/client/.next/server/chunks/runtime.js': generated,
    'packages/client/.next/standalone/packages/client/.next/types/validator.ts': generated,
    'packages/spa/.react-router/types/app/+types/root.ts': generated,
    'packages/client/src/page.ts': ['// @ts-ignore', 'export const y = 1', ''].join('\n')
  })
  try {
    const result = checkSuppressions(repo)
    assert.deepEqual(
      result.findings.map((finding) => {
        return { file: finding.file, line: finding.line }
      }),
      [{ file: 'packages/client/src/page.ts', line: 1 }]
    )
    assert.equal(result.inventory['source files scanned'], 1)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('knip.jsonc の ignore entry は理由 comment 必須', () => {
  const repo = fixtureRepo({
    'knip.jsonc': [
      '{',
      '  "ignoreDependencies": [',
      '    // vite-cli を vp CLI 提供として読む',
      '    "vite-cli",',
      '    "uncommented-dep"',
      '  ]',
      '}',
      ''
    ].join('\n')
  })
  try {
    const result = checkSuppressions(repo)
    assert.equal(result.inventory['knip ignore entries'], 2)
    assert.deepEqual(
      result.findings.map((finding) => {
        return { file: finding.file, line: finding.line }
      }),
      [{ file: 'knip.jsonc', line: 5 }]
    )
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})

test('gitleaks allowlist entry は # comment 必須', () => {
  const repo = fixtureRepo({
    '.gitleaks.toml': [
      '[allowlist]',
      'regexes = [',
      '  # 例示専用のダミー token 定義',
      '  "EXAMPLE_DUMMY_TOKEN",',
      '  "NO_COMMENT_TOKEN",',
      ']',
      ''
    ].join('\n')
  })
  try {
    const result = checkSuppressions(repo)
    assert.equal(result.inventory['gitleaks allowlist entries'], 2)
    assert.deepEqual(
      result.findings.map((finding) => {
        return { file: finding.file, line: finding.line }
      }),
      [{ file: '.gitleaks.toml', line: 5 }]
    )
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
