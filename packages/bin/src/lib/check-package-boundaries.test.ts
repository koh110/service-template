import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkPackageBoundaries } from './check-package-boundaries.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `package-boundaries-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

test('許可された依存方向と shared entrypoint では findings 0', () => {
  const root = fixture('compliant', {
    'packages/api/src/app.ts':
      "import { createDb } from 'shared/src/db'\nimport type * as schema from 'shared/src/schema'\nimport { ENV } from './config.js'\n",
    'packages/api/src/config.ts': 'export const ENV = {}\n',
    'packages/client/src/app.ts': "import type { Result } from 'shared/src/index'\n",
    'packages/task/src/tasks/hello/index.ts': "import * as tables from 'shared/src/tables'\n",
    'packages/shared/src/index.ts': "export * from './generated/schema.js'\n",
    'packages/shared/src/generated/schema.ts': 'export type Schema = {}\n',
    'packages/spa/src/app.tsx': "import { createRoot } from 'react-dom/client'\n",
    'packages/bin/src/index.ts': "import { parseArgs } from 'node:util'\n"
  })
  const result = checkPackageBoundaries(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('runtime package 間の import と shared の逆依存を検出する', () => {
  const root = fixture('cross-package', {
    'packages/api/src/app.ts': "import { hello } from 'client/src/hello'\n",
    'packages/task/src/index.ts': "import { createDb } from 'api/src/database'\n",
    'packages/shared/src/db.ts': "import { client } from 'spa/src/client'\n"
  })
  const result = checkPackageBoundaries(root)
  assert.equal(result.exitCode, 1)
  assert.equal(result.findings.length, 3)
})

test('shared の exports 外 subpath と generated direct import を検出する', () => {
  const root = fixture('shared-deep', {
    'packages/client/src/app.ts':
      "import { internal } from 'shared/src/lib/internal'\nimport { schema } from 'shared/src/generated/schema.js'\n"
  })
  const result = checkPackageBoundaries(root)
  assert.equal(result.exitCode, 1)
  assert.equal(result.findings.length, 2)
})

test('package root を超える relative import を検出する', () => {
  const root = fixture('relative-escape', {
    'packages/api/src/handlers/handler.ts': "import { helper } from '../../../shared/src/db.js'\n"
  })
  const result = checkPackageBoundaries(root)
  assert.equal(result.exitCode, 1)
  assert.equal(result.findings.length, 1)
})

test('走査対象が 0 件なら fail-closed で失敗する', () => {
  const root = fixture('empty', {})
  const result = checkPackageBoundaries(root)
  assert.equal(result.exitCode, 1)
  assert.equal(result.findings.length, 1)
})
