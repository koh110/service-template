import { PrismaPg } from '@prisma/adapter-pg'
import postgres from '@prisma/orm-postgres/runtime'
import { contractFromJson } from '@prisma/orm-postgres/static'
import type { Contract } from './generated/prisma8/contract.d.js'
import contractJson from './generated/prisma8/contract.json' with { type: 'json' }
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

// Prisma 8 の contract ベース ORM 用ファクトリ。
// Stage 3 では production の呼び出し側 (api / task) のみが使う。
// test 基盤 (globalSetup / test/util) は Prisma 7 の createDb のまま残し、
// $executeRawUnsafe / $disconnect / Prisma.ModelName 等の Prisma 7 専用 API に依存する。
const contract = contractFromJson<Contract>(contractJson)

export function createDbOrm(connectionString: string) {
  return postgres({ contract, url: connectionString })
}
