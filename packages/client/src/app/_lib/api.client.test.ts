import { afterEach, expect, test, vi } from 'vite-plus/test'
import { client, extractErrorMessage, fetcher } from './api.client'

// api.client() は `/proxy/api/...` を credentials: 'include' で叩く薄いラッパ
// (実利用例: _components/RenameUserSample.tsx)。global.fetch をモックして
// 叩かれる URL / method / body / credentials を保証するサンプルテスト。
afterEach(() => {
  vi.unstubAllGlobals()
})

test('PUT は /proxy/api/... を credentials: include で body 付きで叩く', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    return new Response(JSON.stringify({ message: 'user updated' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const res = await client('/proxy/api/user/1', {
    path: '/api/user/{id}',
    method: 'put',
    parameters: {
      path: { id: 1 }
    },
    requestBody: { name: 'sample' }
  })

  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0] ?? []
  expect(url).toBe('/proxy/api/user/1')
  expect(String(init?.method).toLowerCase()).toBe('put')
  expect(init?.credentials).toBe('include')
  expect(JSON.parse(String(init?.body))).toEqual({ name: 'sample' })

  // JSON レスポンスは body が parse 済みで返る
  expect(res.status).toBe(200)
  expect(res.body).toEqual({ message: 'user updated' })
})

test('エラーレスポンスは extractErrorMessage で表示用メッセージに落とす', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    return new Response(
      JSON.stringify({
        type: 'about:blank',
        title: 'Unauthorized',
        status: 401,
        detail: 'session expired'
      }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    )
  })
  vi.stubGlobal('fetch', fetchMock)

  const res = await client('/proxy/api/user/1', {
    path: '/api/user/{id}',
    method: 'put',
    parameters: {
      path: { id: 1 }
    },
    requestBody: { name: 'sample' }
  })

  expect(res.status).toBe(401)
  expect(extractErrorMessage(res.body)).toBe('session expired')
})

test('fetcher は通信例外を { ok: false, status: 500 } の Result に落とす', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    throw new Error('network down')
  })
  vi.stubGlobal('fetch', fetchMock)

  const updateName = fetcher(async (): Promise<{ ok: boolean; status: number; body: unknown }> => {
    const res = await client('/proxy/api/user/1', {
      path: '/api/user/{id}',
      method: 'put',
      parameters: {
        path: { id: 1 }
      },
      requestBody: { name: 'sample' }
    })
    if (res.status === 200) {
      return { ok: true, ...res }
    }
    return { ok: false, ...res }
  })

  const result = await updateName()
  expect(result.ok).toBe(false)
  expect(result.status).toBe(500)
  // fetcher の fallback body は例外の文字列表現。extractErrorMessage は
  // Problem Details(`detail`)からの抽出入口なので、それ以外の場合は汎用
  // メッセージになる(表示文言の単一入口 as is)
  expect(String(result.body)).toContain('network down')
  expect(extractErrorMessage(result.body)).toBe('エラーが発生しました')
})
