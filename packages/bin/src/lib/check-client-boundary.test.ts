import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkClientBoundary } from './check-client-boundary.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `client-boundary-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

test('compliant: proxy 経由・api.client・Server Action・自前 route は検出なし', () => {
  const root = fixture('compliant', {
    'packages/client/src/app/_components/Sample.tsx': `'use client'
import { client, extractErrorMessage } from '../_lib/api.client'

export async function load() {
  const res = await client('/proxy/api/user/1', { method: 'put' })
  return extractErrorMessage(res.body)
}
`,
    'packages/client/src/app/login/page.tsx': `'use client'

export async function submit() {
  return fetch('/api/auth/session', { method: 'POST' })
}
`,
    'packages/client/src/app/(authenticated)/actions.ts': `'use server'
import { client } from '../_lib/api'

export async function load() {
  return client('/api/user', { method: 'get' })
}
`,
    'packages/client/src/app/_lib/api.ts': `export function helper(body: unknown) {
  return (body as { detail: string }).detail
}
`
  })
  const result = checkClientBoundary(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('client component からの server-only import を検出する', () => {
  const root = fixture('server-import', {
    'packages/client/src/app/_components/Bad.tsx': `'use client'
import { client } from '../_lib/api'
import { API_URI } from '../../config.server'

export const x = client
export const y = API_URI
`
  })
  const result = checkClientBoundary(root)
  assert.equal(result.exitCode, 1)
  const messages = result.findings
    .map((f) => {
      return f.message
    })
    .join('\n')
  assert.match(messages, /server-only/)
  assert.equal(result.findings.length, 2)
})

test('直書き fetch(/api/...) を検出する', () => {
  const root = fixture('direct-fetch', {
    'packages/client/src/app/_components/Bad.tsx': `'use client'

export async function load() {
  return fetch('/api/user/1', { method: 'PUT' })
}
`
  })
  const result = checkClientBoundary(root)
  assert.equal(result.exitCode, 1)
  assert.match(result.findings[0]?.message ?? '', /\/proxy\/api\//)
})

test('.detail 直接参照と useActionState を検出する', () => {
  const root = fixture('error-shape', {
    'packages/client/src/app/_components/Bad.tsx': `'use client'
import { useActionState } from 'react'

export function show(body: { detail: string }) {
  const [state] = useActionState(async () => null, null)
  return body.detail
}
`
  })
  const result = checkClientBoundary(root)
  assert.equal(result.exitCode, 1)
  const messages = result.findings
    .map((f) => {
      return f.message
    })
    .join('\n')
  assert.match(messages, /\.detail/)
  assert.match(messages, /useActionState/)
})

test('packages/client/src がない場合は findings 0', () => {
  const root = mkdtempSync(join(tmpdir(), 'client-boundary-empty-'))
  const result = checkClientBoundary(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})
