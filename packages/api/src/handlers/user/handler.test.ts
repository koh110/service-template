import * as tables from 'shared/src/tables'
import { test as baseTest, beforeAll, expect } from 'vite-plus/test'
import { createUserSeed } from '../../../test/seeds/index.js'
import { getTestDbClient, truncateTables } from '../../../test/util.js'
import { listUser } from './handler.js'

let dbClient: Awaited<ReturnType<typeof getTestDbClient>>

beforeAll(async () => {
  dbClient = await getTestDbClient(process.env)
  await truncateTables(dbClient, [tables.user])
  return async () => {
    await dbClient.$client.end()
  }
})

const test = baseTest.extend<{
  seeds: {
    count: number
    users: (typeof tables.user.$inferSelect)[]
  }
}>({
  seeds: async ({ task }, use) => {
    const users = await dbClient
      .insert(tables.user)
      .values([
        createUserSeed({ name: 'user1' }, task.id),
        createUserSeed({ name: 'user2' }, task.id)
      ])
      .returning()

    await use({ count: users.length, users })
  }
})

test('listUser', async ({ seeds }) => {
  const res = await listUser({ dbClient })
  expect(res.count).toBe(seeds.count)
  expect(res.user.length).toBe(seeds.count)
})
