import { parseArgs } from 'node:util'
import { logger } from './lib/logger/index.js'

const { positionals } = parseArgs({
  allowPositionals: true,
  strict: false
})

async function main() {
  const command = positionals[0] ?? '(未指定)'
  logger.log({ label: 'task', body: 'start', meta: { command } })

  switch (command) {
    case 'migrate': {
      const { loadDatabaseConfig } = await import('./config.js')
      const { migrate } = await import('./tasks/migrate/index.js')
      const { url } = loadDatabaseConfig()
      await migrate({ url })
      break
    }
    case 'hello': {
      const { loadDatabaseConfig } = await import('./config.js')
      const { createDb } = await import('shared/src/db')
      const { hello } = await import('./tasks/hello/index.js')
      const { url } = loadDatabaseConfig()
      const dbClient = createDb(url)
      try {
        const message = await hello({
          dbClient,
          name: positionals[1] ?? 'world'
        })
        logger.log({ label: 'hello', body: message })
      } finally {
        await dbClient.$client.end()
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
