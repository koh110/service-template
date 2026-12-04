import { NextRequest } from 'next/server'
import { expect, test, vi } from 'vite-plus/test'

vi.mock('server-only', () => {
  return {}
})

const { DELETE, POST } = await import('./route')

function makeSessionRequest(options: { origin?: string; body?: unknown }) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (options.origin !== undefined) {
    headers.set('origin', options.origin)
  }
  return new NextRequest('http://localhost:3000/api/auth/session', {
    method: 'POST',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  })
}

test('rejects requests without a matching origin', async () => {
  const request = makeSessionRequest({
    origin: 'http://evil.example.com',
    body: { idToken: 'a@example.com' }
  })

  const res = await POST(request)

  expect(res.status).toBe(403)
})

test('rejects requests with a missing origin header', async () => {
  const request = makeSessionRequest({ body: { idToken: 'a@example.com' } })

  const res = await POST(request)

  expect(res.status).toBe(403)
})

test('rejects requests without an idToken', async () => {
  const request = makeSessionRequest({
    origin: 'http://localhost:3000',
    body: {}
  })

  const res = await POST(request)

  expect(res.status).toBe(400)
})

test('issues an httpOnly session cookie for a valid idToken', async () => {
  const request = makeSessionRequest({
    origin: 'http://localhost:3000',
    body: { idToken: 'a@example.com' }
  })

  const res = await POST(request)

  expect(res.status).toBe(200)
  const setCookie = res.cookies.get('session')
  expect(setCookie?.httpOnly).toBe(true)
  expect(setCookie?.sameSite).toBe('lax')
  expect(setCookie?.value.length).toBeGreaterThan(0)
  // non-production(local/test)では Secure なし。production 向け Secure は下記 matrix test。
  expect(setCookie?.secure).toBe(false)
  expect(setCookie?.maxAge).toBe(24 * 60 * 60)
  expect(setCookie?.path).toBe('/')
})

test('DELETE clears the session cookie', async () => {
  const res = await DELETE()

  expect(res.status).toBe(200)
  const setCookie = res.cookies.get('session')
  expect(setCookie?.value).toBe('')
})

// production では session cookie が Secure である契約(issue #48)。
// localAuthProvider の production fail-closed を回避するため authProvider を
// mock し、constants を production へ差し替えて cookie 属性だけを検証する。
test('production: session cookie は Secure + HttpOnly + SameSite + expiry + path 付き', async () => {
  vi.resetModules()
  vi.doMock('../../../../constants', () => {
    return { NEXT_PUBLIC_ENV: { production: true, test: false, local: false } }
  })
  vi.doMock('../../../_lib/auth/index', () => {
    return {
      SESSION_COOKIE_NAME: 'session',
      authProvider: {
        verifyIdToken: async () => {
          return { sub: 'a@example.com' }
        },
        createSessionCookie: async () => {
          return 'production-session-cookie'
        }
      }
    }
  })
  const { POST: productionPost } = await import('./route')

  const request = makeSessionRequest({
    origin: 'http://localhost:3000',
    body: { idToken: 'a@example.com' }
  })
  const res = await productionPost(request)

  expect(res.status).toBe(200)
  const setCookie = res.cookies.get('session')
  expect(setCookie?.secure).toBe(true)
  expect(setCookie?.httpOnly).toBe(true)
  expect(setCookie?.sameSite).toBe('lax')
  expect(setCookie?.maxAge).toBe(24 * 60 * 60)
  expect(setCookie?.path).toBe('/')
})
