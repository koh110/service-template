import { NextRequest } from 'next/server'
import { afterEach, expect, test, vi } from 'vite-plus/test'

vi.mock('server-only', () => {
  return {}
})

// proxy route は cookies() と isLogin() から session を読む。mock factory 時点で
// 固定せず、holder を経由して call 時に state を評価する。
const sessionState: { cookieValue?: string; loginOk: boolean } = { loginOk: true }

vi.mock('next/headers', () => {
  return {
    cookies: async () => {
      return {
        get: (_name: string) => {
          if (sessionState.cookieValue === undefined) {
            return undefined
          }
          return { value: sessionState.cookieValue }
        }
      }
    }
  }
})

vi.mock('../../../_lib/auth.server', () => {
  return {
    isLogin: async () => {
      if (!sessionState.loginOk || sessionState.cookieValue === undefined) {
        return { ok: false }
      }
      return { ok: true, claims: { sub: 'proxy-test@example.com' } }
    }
  }
})

// backend URI は server-only config。fetch mock の URL 検証用に固定する。
vi.mock('../../../../config.server', () => {
  return { API_URI: 'https://backend.test.internal' }
})

const { DELETE, GET, POST, PUT } = await import('./route')

const SESSION_TOKEN = ['proxy', 'session', 'token'].join('-')
const BACKEND_PARAMS = { params: Promise.resolve({ path: ['user', '1'] }) }

function makeProxyRequest(
  method: string,
  options: { search?: string; headers?: Record<string, string>; body?: string } = {}
) {
  return new NextRequest(`http://localhost:3000/proxy/api/user/1${options.search ?? ''}`, {
    method,
    headers: options.headers ?? {},
    body: options.body
  })
}

function backendResponse(init: { status: number; headers: Record<string, string>; body?: string }) {
  return new Response(init.body ?? JSON.stringify({ ok: true }), {
    status: init.status,
    headers: init.headers
  })
}

function stubBackendFetch() {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    return backendResponse({ status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  sessionState.cookieValue = undefined
  sessionState.loginOk = true
  vi.unstubAllGlobals()
})

test('session cookie なしでは backend を呼ばず 401 を返す', async () => {
  const fetchMock = stubBackendFetch()

  const res = await GET(makeProxyRequest('GET'), BACKEND_PARAMS)

  expect(res.status).toBe(401)
  expect(fetchMock).not.toHaveBeenCalled()
})

test('session cookie があっても isLogin 失敗なら backend を呼ばず 401 を返す', async () => {
  sessionState.cookieValue = SESSION_TOKEN
  sessionState.loginOk = false
  const fetchMock = stubBackendFetch()

  const res = await GET(makeProxyRequest('GET'), BACKEND_PARAMS)

  expect(res.status).toBe(401)
  expect(fetchMock).not.toHaveBeenCalled()
})

test('GET は正規用途として query 付きで backend へ forward される', async () => {
  sessionState.cookieValue = SESSION_TOKEN
  const fetchMock = stubBackendFetch()

  const res = await GET(makeProxyRequest('GET', { search: '?page=2&limit=10' }), BACKEND_PARAMS)

  expect(res.status).toBe(200)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0] ?? []
  expect(String(url)).toBe('https://backend.test.internal/api/user/1?page=2&limit=10')
  expect(init?.method).toBe('GET')
  expect(init?.body).toBeUndefined()
  const headers = new Headers(init?.headers)
  // Content-Type 未指定は application/json 既定で forward する
  expect(headers.get('content-type')).toBe('application/json')
  // Authorization は session cookie から server 側で構築する
  expect(headers.get('authorization')).toBe(`Bearer ${SESSION_TOKEN}`)
})

test('browser の Authorization / 非 allowlist header は forward しない', async () => {
  sessionState.cookieValue = SESSION_TOKEN
  const fetchMock = stubBackendFetch()

  const res = await POST(
    makeProxyRequest('POST', {
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ***',
        'x-internal': 'leak'
      },
      body: JSON.stringify({ name: 'sample' })
    }),
    BACKEND_PARAMS
  )

  expect(res.status).toBe(200)
  const [url, init] = fetchMock.mock.calls[0] ?? []
  expect(String(url)).toBe('https://backend.test.internal/api/user/1')
  const headers = new Headers(init?.headers)
  expect(headers.get('authorization')).toBe(`Bearer ${SESSION_TOKEN}`)
  expect(headers.get('x-internal')).toBeNull()
  expect(headers.get('content-type')).toBe('application/json')
  expect(init?.body).toBe(JSON.stringify({ name: 'sample' }))
})

test('backend response header は allowlist(Content-Type)だけ返し status は pass-through する', async () => {
  sessionState.cookieValue = SESSION_TOKEN
  const fetchMock = vi.fn(async () => {
    return backendResponse({
      status: 404,
      headers: {
        'Content-Type': 'application/json',
        'x-backend-internal': 'secret',
        'Set-Cookie': 'backend-session=1'
      },
      body: JSON.stringify({ message: 'not found' })
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const res = await GET(makeProxyRequest('GET'), BACKEND_PARAMS)

  expect(res.status).toBe(404)
  expect(res.headers.get('content-type')).toBe('application/json')
  expect(res.headers.get('x-backend-internal')).toBeNull()
  expect(res.headers.get('set-cookie')).toBeNull()
  expect(await res.json()).toEqual({ message: 'not found' })
})

// POST / PUT / DELETE の Origin / CSRF 検証は issue #48 の policy 定義待ち(owner 判断)。
// ここは現状の forward 挙動を固定するテストに留める。
test('POST / PUT / DELETE は state-changing request として body 付きで forward される', async () => {
  sessionState.cookieValue = SESSION_TOKEN
  const handlers = { DELETE, PUT, POST }
  const fetchMock = stubBackendFetch()

  for (const [method, handler] of Object.entries(handlers)) {
    const res = await handler(
      makeProxyRequest(method, { body: JSON.stringify({ v: 1 }) }),
      BACKEND_PARAMS
    )
    expect(res.status).toBe(200)
    const [, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] ?? []
    expect(init?.method).toBe(method)
    expect(init?.body).toBe(JSON.stringify({ v: 1 }))
  }
  expect(fetchMock).toHaveBeenCalledTimes(3)
})
