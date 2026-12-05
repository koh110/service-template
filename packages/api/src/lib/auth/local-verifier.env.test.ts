import { afterEach, expect, test, vi } from 'vite-plus/test'

// localTokenVerifier の environment matrix contract test(issue #46)。
// 基準: APP_ENV が local/test のときだけ動作し、production・未設定・unknown は
// 理由を伴って拒否する(fail-closed)。APP_ENV は module import 時に評価されるため、
// vi.resetModules() と dynamic import で matrix ごとに再評価させる。
async function loadLocalTokenVerifier(appEnv: string | undefined) {
  if (appEnv === undefined) {
    delete process.env.APP_ENV
  } else {
    process.env.APP_ENV = appEnv
  }
  vi.resetModules()
  const { localTokenVerifier } = await import('./local-verifier.js')
  return localTokenVerifier
}

function validToken() {
  const claims = {
    sub: 'user-1',
    exp: Date.now() + 60_000
  }
  return Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url')
}

afterEach(() => {
  process.env.APP_ENV = 'test'
  vi.resetModules()
})

test('APP_ENV=local では valid token から claims を返す', async () => {
  const verifier = await loadLocalTokenVerifier('local')
  const claims = await verifier.verify(validToken())
  expect(claims.sub).toBe('user-1')
  expect(typeof claims.exp).toBe('number')
})

test('APP_ENV=test では valid token から claims を返す', async () => {
  const verifier = await loadLocalTokenVerifier('test')
  const claims = await verifier.verify(validToken())
  expect(claims.sub).toBe('user-1')
})

test('APP_ENV=local でも malformed / expired token は拒否する', async () => {
  const verifier = await loadLocalTokenVerifier('local')
  await expect(verifier.verify('not-base64-json!!!')).rejects.toThrow('malformed token')
  const expired = Buffer.from(
    JSON.stringify({ sub: 'user-1', exp: Date.now() - 1 }),
    'utf-8'
  ).toString('base64url')
  await expect(verifier.verify(expired)).rejects.toThrow('token expired')
})

test('APP_ENV=production では valid token でもスタブ利用を拒否する', async () => {
  const verifier = await loadLocalTokenVerifier('production')
  await expect(verifier.verify(validToken())).rejects.toThrow(
    'localTokenVerifier is only usable when APP_ENV is "local" or "test"'
  )
})

test('APP_ENV 未設定では fail-closed で拒否する', async () => {
  const verifier = await loadLocalTokenVerifier(undefined)
  await expect(verifier.verify(validToken())).rejects.toThrow(
    'localTokenVerifier is only usable when APP_ENV is "local" or "test"'
  )
})

test('APP_ENV の unknown 値・大小文字違いも拒否する', async () => {
  for (const appEnv of ['unknown', 'Test', 'LOCAL', 'production '] as const) {
    const verifier = await loadLocalTokenVerifier(appEnv)
    await expect(verifier.verify(validToken())).rejects.toThrow(
      'localTokenVerifier is only usable when APP_ENV is "local" or "test"'
    )
  }
})
