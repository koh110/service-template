import { Prisma } from 'shared/src/prisma'
import { test as baseTest, beforeAll, expect } from 'vite-plus/test'
import { createUserSeed } from '../../../../test/seeds/index.js'
import { getTestDbClient, getTestDbOrmClient, truncateTables } from '../../../../test/util.js'
import { updateUser } from './handler.js'

// seed / truncate は Prisma 7 の client、handler 呼び出しは Prisma 8 の client
let seedClient: Awaited<ReturnType<typeof getTestDbClient>>
let dbClient: Awaited<ReturnType<typeof getTestDbOrmClient>>

beforeAll(async () => {
  seedClient = await getTestDbClient(process.env)
  await seedClient.$connect()
  await truncateTables(seedClient, [Prisma.ModelName.user])
  dbClient = await getTestDbOrmClient(process.env)
  return async () => {
    await dbClient.close()
    await seedClient.$disconnect()
  }
})

const userSeedArgs = {} satisfies Prisma.userDefaultArgs
const test = baseTest.extend<{
  seeds: {
    count: number
    users: Prisma.userGetPayload<typeof userSeedArgs>[]
  }
}>({
  seeds: async ({ task }, use) => {
    const data = [
      createUserSeed({ name: 'user1' }, task.id),
      createUserSeed({ name: 'user2' }, task.id)
    ] satisfies Prisma.userCreateManyArgs['data']

    const res = await seedClient.user.createMany({ data })

    const users = await seedClient.user.findMany({
      where: {
        name: {
          in: data.map((e) => {
            return e.name
          })
        }
      }
    })

    await use({ count: res.count ?? 0, users })
  }
})

test('updateUser: success', async ({ seeds }) => {
  const target = seeds.users[0]
  const before = await seedClient.user.findUnique({ where: { id: target.id } })

  const updateValue = 'updated_name'
  await updateUser({ dbClient, id: target.id, body: { name: updateValue } })

  const after = await seedClient.user.findUnique({ where: { id: target.id } })
  expect(before!.name).not.toBe(after!.name)
  expect(after!.name).toBe(updateValue)
})

test('updateUser: undefined', async ({ seeds }) => {
  const target = seeds.users[0]
  const before = await seedClient.user.findUnique({ where: { id: target.id } })

  await updateUser({ dbClient, id: target.id, body: { name: undefined } })

  const after = await seedClient.user.findUnique({ where: { id: target.id } })
  expect(before!.name).toBe(after!.name)
})
