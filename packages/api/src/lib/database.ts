import { createDbOrm } from 'shared/src/db'
import { DATABASE } from '../config.js'

// 単一入口: Prisma 8 の contract ベース ORM 結線は shared/src/db の
// createDbOrm に寄せる (Prisma 7 の createDb は test 基盤が使う)
export function createClient() {
  return createDbOrm(DATABASE.url)
}
