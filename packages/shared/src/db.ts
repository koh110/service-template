import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './prisma.js'

// Prisma 7 の driver adapter 結線のサンプルファクトリ。
// shared/src/prisma の generated client には接続情報が無いため、
// pg 适配器 (@prisma/adapter-pg) を注入して PrismaClient を生成する入口を
// shared 側で持つ。接続 string は env を知る consumer (api の実行時 config、
// test の globalSetup 等) から渡す — shared は env を知らない。
// api は src/lib/database.ts と test/ 全体がこの createDb を経由する。
export function createDb(connectionString: string) {
  const adapter = new PrismaPg({ connectionString })
  return new PrismaClient({ adapter })
}
