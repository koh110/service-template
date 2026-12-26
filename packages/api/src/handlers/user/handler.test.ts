import { Prisma } from 'shared/src/prisma'
import { test as baseTest, beforeAll, expect } from 'vite-plus/test'
import { createUserSeed } from '../../../test/seeds/index.js'
import { getTestDbClient, getTestDbOrmClient, truncateTables } from '../../../test/util.js'
import { listUser } from './handler.js'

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

test('listUser', async ({ seeds }) => {
  const res = await listUser({ dbClient })
  expect(res.count).toBe(seeds.count)
  expect(res.user.length).toBe(seeds.count)
})
