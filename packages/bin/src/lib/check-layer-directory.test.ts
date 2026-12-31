import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkLayerDirectory } from './check-layer-directory.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `layer-directory-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

test('compliant: features は domain のみ、component は _components 配下なら検出なし', () => {
  const root = fixture('compliant', {
    'packages/api/src/features/user/service.ts': `import { getUser } from './repo.js'\n\nexport function renameUser(id: string) {\n  return getUser(id)\n}\n`,
    'packages/api/src/handlers/user/handler.ts': `import { renameUser } from '../../features/user/service.js'\n\nexport function handle() {\n  return renameUser('1')\n}\n`,
    'packages/client/src/app/_components/Button.tsx': 'export function Button() { return null }\n',
    'packages/client/src/app/login/_components/LoginForm.tsx':
      'export function LoginForm() { return null }\n',
    'packages/client/src/app/login/page.tsx': 'export default function Page() { return null }\n',
    'packages/client/src/app/_lib/api.ts': 'export const api = {}\n'
  })
  const result = checkLayerDirectory(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('no features/app dirs: 対象ディレクトリが無ければスキップ', () => {
  const root = fixture('nodirs', {
    'packages/task/src/lib/util.ts': 'export const x = 1\n'
  })
  const result = checkLayerDirectory(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('features から hono への import は検出', () => {
  const root = fixture('hono', {
    'packages/api/src/features/user/service.ts': `import { Hono } from 'hono'\n\nexport const app = new Hono()\n`
  })
  const result = checkLayerDirectory(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /hono/)
  assert.equal(result.exitCode, 1)
})

test('features から handlers への相対 import は検出', () => {
  const root = fixture('handlers', {
    'packages/api/src/features/user/service.ts': `import { handle } from '../../handlers/user/handler.js'\n\nexport const x = handle\n`
  })
  const result = checkLayerDirectory(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /handlers/)
  assert.equal(result.exitCode, 1)
})

test('_components 外の .tsx component は検出', () => {
  const root = fixture('misplaced', {
    'packages/client/src/app/login/LoginForm.tsx': 'export function LoginForm() { return null }\n'
  })
  const result = checkLayerDirectory(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /_components/)
  assert.equal(result.exitCode, 1)
})

test('予約ファイル(page/layout/route)は _components 外でも検出しない', () => {
  const root = fixture('reserved', {
    'packages/client/src/app/login/page.tsx': 'export default function Page() { return null }\n',
    'packages/client/src/app/layout.tsx': 'export default function Layout() { return null }\n',
    'packages/client/src/app/api/x/route.ts': 'export function GET() {}\n'
  })
  const result = checkLayerDirectory(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})
