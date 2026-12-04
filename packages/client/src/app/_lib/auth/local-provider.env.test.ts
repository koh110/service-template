import { afterEach, expect, test, vi } from 'vite-plus/test'

// localAuthProvider の environment matrix contract test(issue #46)。
// 基準: APP_ENV が local/test のときだけ動作し、production・未設定・unknown は
// 理由を伴って拒否する(fail-closed)。APP_ENV は module import 時に評価されるため、
// vi.resetModules() と dynamic import で matrix ごとに再評価させる。
async function loadLocalAuthProvider(appEnv: string | undefined) {
  if (appEnv === undefined) {
    delete process.env.APP_ENV
  } else {
    process.env.APP_ENV = appEnv
  }
  vi.resetModules()
  const { localAuthProvider } = await import('./local-provider.js')
  return localAuthProvider
}

afterEach(() => {
  process.env.APP_ENV = 'test'
  vi.resetModules()
})

test('APP_ENV=local では login・session 発行・検証が round trip する', async () => {
  const provider = await loadLocalAuthProvider('local')
  const claims = await provider.verifyIdToken('user-1')
  expect(claims.sub).toBe('user-1')
  const cookie = await provider.createSessionCookie(claims, {
    expiresInMs: 60_000
  })
  const session = await provider.verifySessionCookie(cookie)
  expect(session.sub).toBe('user-1')
})

test('APP_ENV=test でも login・session 発行・検証が round trip する', async () => {
  const provider = await loadLocalAuthProvider('test')
  const claims = await provider.verifyIdToken('user-2')
  const cookie = await provider.createSessionCookie(claims, {
    expiresInMs: 60_000
  })
  const session = await provider.verifySessionCookie(cookie)
  expect(session.sub).toBe('user-2')
})

test('APP_ENV=local でも empty idToken・expired cookie は拒否する', async () => {
  const provider = await loadLocalAuthProvider('local')
  await expect(provider.verifyIdToken('')).rejects.toThrow('idToken is required')
  const expiredCookie = Buffer.from(
    JSON.stringify({ sub: 'user-1', exp: Date.now() - 1 }),
    'utf-8'
  ).toString('base64url')
  await expect(provider.verifySessionCookie(expiredCookie)).rejects.toThrow('token expired')
})

test('APP_ENV=production では 3 メソッドすべて拒否する', async () => {
  const provider = await loadLocalAuthProvider('production')
  const message = 'localAuthProvider is only usable when APP_ENV is "local" or "test"'
  await expect(provider.verifyIdToken('user-1')).rejects.toThrow(message)
  await expect(
    provider.createSessionCookie(
      { sub: 'user-1', exp: Date.now() },
      {
        expiresInMs: 1000
      }
    )
  ).rejects.toThrow(message)
  await expect(provider.verifySessionCookie('any-cookie')).rejects.toThrow(message)
})

test('APP_ENV 未設定では fail-closed で拒否する', async () => {
  const provider = await loadLocalAuthProvider(undefined)
  await expect(provider.verifyIdToken('user-1')).rejects.toThrow(
    'localAuthProvider is only usable when APP_ENV is "local" or "test"'
  )
})

test('APP_ENV の unknown 値・大小文字違いも拒否する', async () => {
  for (const appEnv of ['unknown', 'Test', 'LOCAL', 'production '] as const) {
    const provider = await loadLocalAuthProvider(appEnv)
    await expect(provider.verifyIdToken('user-1')).rejects.toThrow(
      'localAuthProvider is only usable when APP_ENV is "local" or "test"'
    )
  }
})
