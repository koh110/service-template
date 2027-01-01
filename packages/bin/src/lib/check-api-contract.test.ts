import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkApiContract } from './check-api-contract.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `api-contract-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const TSP = `
import "@typespec/http";
using Http;
namespace MyProducts;

@route("/api/user")
interface User {
  @get listUser(@header("Authorization") auth: string): {
    @statusCode statusCode: 200;
    @body body: { count: integer };
  };

  @route("/{id}")
  @put
  updateUser(
    @header("Authorization") auth: string,
    @path id: integer,
  ): {
    @statusCode statusCode: 200;
    @body body: { message: string };
  };
}

@route("/healthcheck")
interface HealthCheckApi {
  @get
  healthcheck(): {
    @statusCode statusCode: 200;
    @body body: "ok";
  };
}
`

const APP = `
import { Hono } from 'hono'
import { verifyAuthorizationMiddleware } from './lib/middleware.js'

export function createApp() {
  const app = new Hono()
  app.get('/healthcheck', async (c) => c.text('ok'))
  app.get('/api/user', verifyAuthorizationMiddleware(), async (c) => c.json({ count: 0 }))
  app.put('/api/user/:id', verifyAuthorizationMiddleware(), async (c) => c.json({ message: 'ok' }))
  return app
}
`

function compliant(): Record<string, string> {
  return {
    'packages/shared/typespec/user.tsp': TSP,
    'packages/api/src/app.ts': APP,
    'packages/api/src/handlers/user/handler.ts': 'export function listUser() {}\n',
    'packages/api/src/handlers/user/{id}/handler.ts': 'export function updateUser() {}\n'
  }
}

test('compliant: {id}/:id 正規化・auth・handler 配置が揃えば findings 0', () => {
  const result = checkApiContract(fixture('compliant', compliant()))
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('spec にある endpoint の runtime route 欠落を検出する', () => {
  const files = compliant()
  files['packages/api/src/app.ts'] = APP.replace(
    "  app.put('/api/user/:id', verifyAuthorizationMiddleware(), async (c) => c.json({ message: 'ok' }))\n",
    ''
  )
  const result = checkApiContract(fixture('missing-route', files))
  assert.equal(result.exitCode, 1)
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('put /api/user/:id')
    })
  )
})

test('spec に無い runtime route を検出する', () => {
  const files = compliant()
  files['packages/api/src/app.ts'] += "\napp.get('/api/extra', async (c) => c.json({}))\n"
  const result = checkApiContract(fixture('extra-route', files))
  assert.equal(result.exitCode, 1)
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('spec に無い runtime route')
    })
  )
})

test('handler ファイルの欠落を検出する', () => {
  const files = compliant()
  delete files['packages/api/src/handlers/user/{id}/handler.ts']
  const result = checkApiContract(fixture('missing-handler', files))
  assert.equal(result.exitCode, 1)
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('handler ファイルが無い')
    })
  )
})

test('protected endpoint から auth middleware が抜けたら auth drift を検出する', () => {
  const files = compliant()
  files['packages/api/src/app.ts'] = APP.replace(
    "app.get('/api/user', verifyAuthorizationMiddleware(), async",
    "app.get('/api/user', async"
  )
  const result = checkApiContract(fixture('auth-drift', files))
  assert.equal(result.exitCode, 1)
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('auth drift')
    })
  )
})

test('public endpoint に不要な auth middleware が付いていたら auth drift を検出する', () => {
  const files = compliant()
  files['packages/api/src/app.ts'] = APP.replace(
    "app.get('/healthcheck', async",
    "app.get('/healthcheck', verifyAuthorizationMiddleware(), async"
  )
  const result = checkApiContract(fixture('public-auth', files))
  assert.equal(result.exitCode, 1)
  assert.ok(
    result.findings.some((f) => {
      return f.message.includes('auth drift')
    })
  )
})

test('走査対象が 0 件なら fail-closed で失敗する', () => {
  const result = checkApiContract(fixture('empty', {}))
  assert.equal(result.exitCode, 1)
  assert.equal(result.findings.length, 1)
})
