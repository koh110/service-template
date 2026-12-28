import { eq } from 'drizzle-orm'
import * as tables from 'shared/src/tables'
import { test as baseTest, beforeAll, expect } from 'vite-plus/test'
import { createUserSeed } from '../../../../test/seeds/index.js'
import { getTestDbClient, truncateTables } from '../../../../test/util.js'
import { updateUser } from './handler.js'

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
    // updated_at が更新されたかを判定できるよう、現在時刻と重ならない値にする
    const updated_at = new Date('2000-01-01T00:00:00Z')
    const users = await dbClient
      .insert(tables.user)
      .values([
        createUserSeed({ name: 'user1', updated_at }, task.id),
        createUserSeed({ name: 'user2', updated_at }, task.id)
      ])
      .returning()

    await use({ count: users.length, users })
  }
})

async function findUser(id: number) {
  const [user] = await dbClient.select().from(tables.user).where(eq(tables.user.id, id))
  return user
}

test('updateUser: success', async ({ seeds }) => {
  const target = seeds.users[0]!
  const before = await findUser(target.id)

  const updateValue = 'updated_name'
  await updateUser({ dbClient, id: target.id, body: { name: updateValue } })

  const after = await findUser(target.id)
  expect(before!.name).not.toBe(after!.name)
  expect(after!.name).toBe(updateValue)
  expect(after!.updated_at).not.toEqual(before!.updated_at)
})

test('updateUser: undefined', async ({ seeds }) => {
  const target = seeds.users[0]!
  const before = await findUser(target.id)

  await updateUser({ dbClient, id: target.id, body: { name: undefined } })

  const after = await findUser(target.id)
  expect(after).toEqual(before)
})
