import { expect, test } from 'vite-plus/test'
import { getTestDbParameters } from './util.js'

test('API test global setup resolves its Prisma 7 CLI', async () => {
  let loaded = false
  try {
    const globalSetup = await import('./globalSetup.js')
    loaded = typeof globalSetup.setup === 'function'
  } catch {
    loaded = false
  }
  expect(loaded).toBe(true)
})

test('test database URL contains the configured password', async () => {
  const { password, testDbUrl } = await getTestDbParameters(process.env)
  expect(new URL(testDbUrl).password === password).toBe(true)
})
