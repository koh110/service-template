import { sql } from 'drizzle-orm'
import { createDb } from 'shared/src/db'
import { migrateDb } from 'shared/src/migrate'
import type { TestProject } from 'vite-plus/test/node'
import { getTestDbName, getTestDbParameters } from './util.js'

export async function setup({ config }: TestProject) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('not test!!!')
  }

  process.env.DATABASE_URL = 'postgres://xxxx'
  // localTokenVerifier 等の認証スタブは APP_ENV=local/test でのみ動作する
  // (production への fail-closed のため)。テスト実行時は test を明示する。
  process.env.APP_ENV = 'test'

  const { testDbUrl } = await getTestDbParameters(process.env)
  const rootTestDatabaseName = process.env.TEST_DB_ROOT_DATABASE_NAME ?? 'test_db'

  const ROOT_TEST_DATABASE_URL = `${testDbUrl}/${rootTestDatabaseName}`
  console.log('[setup] rootTestDatabaseUrl:', ROOT_TEST_DATABASE_URL)
  const rootClient = createDb(ROOT_TEST_DATABASE_URL)

  const maxWorkers = config?.maxWorkers ?? 1
  console.log('[setup] maxWorkers:', maxWorkers)

  const databaseNames = Array.from({ length: maxWorkers }, (_, index) => {
    return getTestDbName(`${index + 1}`)
  })

  try {
    await Promise.all(
      databaseNames.map(async (databaseName) => {
        const name = sql.identifier(databaseName)
        await rootClient.execute(sql`DROP DATABASE IF EXISTS ${name}`)
        await rootClient.execute(sql`CREATE DATABASE ${name}`)
      })
    )
  } finally {
    await rootClient.$client.end()
  }

  await Promise.all(
    databaseNames.map((databaseName) => {
      return runMigrate({ databaseUrl: testDbUrl, databaseName })
    })
  )
}

async function runMigrate({
  databaseUrl,
  databaseName
}: {
  databaseUrl: string
  databaseName: string
}) {
  console.log('[runMigrate] migrate start:', databaseName)
  await migrateDb(`${databaseUrl}/${databaseName}`)
  console.log('[runMigrate] migrate done')
}
