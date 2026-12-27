import { parseArgs } from 'node:util'
import { logger } from './lib/logger/index.js'

const { positionals } = parseArgs({
  allowPositionals: true,
  strict: false
})

async function main() {
  const command = positionals[0]
  logger.log({ label: 'task', body: 'start', meta: { command } })

  switch (command) {
    case 'migrate': {
      const { migrate } = await import('./tasks/migrate/index.js')
      await migrate()
      break
    }
    case 'hello': {
      const { loadDatabaseConfig } = await import('./config.js')
      const { createClient } = await import('./lib/database.js')
      const { hello } = await import('./tasks/hello/index.js')
      const { url } = loadDatabaseConfig()
      const dbClient = createClient(url)
      try {
        const message = await hello({
          dbClient: {
            countUsers: async () => {
              const { count } = await dbClient.orm.public.user.aggregate((aggregate) => {
                return {
                  count: aggregate.count()
                }
              })
              return count
            }
          },
          name: positionals[1] ?? 'world'
        })
        logger.log({ label: 'hello', body: message })
      } finally {
        await dbClient.close()
      }
      break
    }
    default:
      throw new Error(`unknown task: ${command}`)
  }

  logger.log({ label: 'task', body: 'done', meta: { command } })
}

main().catch((error) => {
  logger.error({ label: 'task', body: 'failed', error })
  process.exit(1)
})
