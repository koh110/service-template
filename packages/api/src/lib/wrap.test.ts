import { HTTPException } from 'hono/http-exception'
import { expect, test } from 'vite-plus/test'
import { createHttpException, numberToHonoHttpStatus, type ProblemDetails } from './wrap.js'

test('numberToHonoHttpStatus: allow list の status はそのまま返す', () => {
  expect(numberToHonoHttpStatus(200)).toBe(200)
  expect(numberToHonoHttpStatus(400)).toBe(400)
  expect(numberToHonoHttpStatus(404)).toBe(404)
  expect(numberToHonoHttpStatus(500)).toBe(500)
})

test('numberToHonoHttpStatus: allow list 外は 500 に丸める', () => {
  expect(numberToHonoHttpStatus(418)).toBe(500)
  expect(numberToHonoHttpStatus(502)).toBe(500)
})

test('createHttpException との併用: 上流由来の数値 status から ProblemDetails 付き HTTPException を作る', () => {
  // 上流レスポンスの status など、number で受け取る値を createHttpException
  // の型付き status へ変換する。allow list 外は 500 扱いになり、
  // 想定外の status がそのままクライアントへ漏れない
  const upstreamStatus = 404
  const error = createHttpException<ProblemDetails>(numberToHonoHttpStatus(upstreamStatus), {
    type: 'about:blank',
    title: 'Not Found',
    status: upstreamStatus,
    detail: 'User not found'
  } satisfies ProblemDetails)

  expect(error).toBeInstanceOf(HTTPException)
  expect(error.status).toBe(404)
  expect(error.getResponse().status).toBe(404)
})

test('createHttpException との併用: allow list 外の数値 status は 500 として透過する', () => {
  const upstreamStatus = 502
  const error = createHttpException<ProblemDetails>(numberToHonoHttpStatus(upstreamStatus), {
    type: 'about:blank',
    title: 'Bad Gateway',
    status: numberToHonoHttpStatus(upstreamStatus),
    detail: 'upstream failure'
  } satisfies ProblemDetails)

  expect(error.status).toBe(500)
  expect(error.getResponse().status).toBe(500)
})
