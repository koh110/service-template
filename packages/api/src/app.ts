import { Hono } from 'hono'
import type * as schema from 'shared/src/schema'
import * as user from './handlers/user/index.js'
import { createClient } from './lib/database.js'
import { accessLogMiddleware, corsMiddleware } from './lib/middleware.js'
import type { ProblemDetails } from './lib/wrap.js'
import { handleError } from './lib/wrap.js'

export async function createApp() {
  // Prisma 8 は lazy connect: 最初のクエリで pool を開くため $connect() は不要
  const dbClient = createClient()

  const app = new Hono()
  app.use(accessLogMiddleware())
  app.use('/api/*', corsMiddleware)
  app.onError(handleError)
  app.notFound((c) => {
    return c.json(
      {
        type: 'about:blank',
        title: 'Not Found',
        status: 404
      } satisfies ProblemDetails,
      404
    )
  })

  app.get('/', (c) => {
    return c.text('Hello')
  })

  app.get('/healthcheck', async (c) => {
    const body =
      'ok' satisfies schema.paths['/healthcheck']['get']['responses'][200]['content']['text/plain']
    return c.text(body)
  })

  user.createRoute(app, dbClient)

  return app
}
