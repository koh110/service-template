import { createDbOrm } from 'shared/src/db'

// Prisma 8 の contract ベース ORM を使う (shared/src/db の createDbOrm)。
// Prisma 7 の PrismaClient 直結は test 基盤 (api/test) のみが使う。
export function createClient(connectionString: string) {
  return createDbOrm(connectionString)
}
