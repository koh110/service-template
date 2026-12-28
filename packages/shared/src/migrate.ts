import { resolve } from 'node:path'
import { is, sql } from 'drizzle-orm'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { Client } from 'pg'
import * as tables from './tables.js'

// build 後の dist/src から見た位置
const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../../drizzle')

// 同時に起動した migration を順番待ちさせる advisory lock の key。同じ DB の他の用途と重ならなければよい
const MIGRATION_LOCK_KEY = 5_170_045

/**
 * 未適用の migration を適用する。drizzle の migrate() は次の 2 つを検出せずに成功扱いにするため、
 * 適用後に確かめて失敗させる。どちらも、放置すると query の実行時まで気付けない。
 */
export async function migrateDb(connectionString: string) {
  // lock は session に紐づくため、pool ではなく 1 本の接続で最後まで行う。接続を閉じれば lock も外れる
  const client = new Client({ connectionString })
  // 実行中に接続が切れたら query の reject として受け取る。listener が無いと process ごと落ちる
  client.on('error', () => {})
  await client.connect()
  try {
    const db = drizzle({ client })
    await db.execute(sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`)
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
    await assertAllMigrationsApplied(db)
    await assertAllColumnsExist(db)
  } finally {
    await client.end()
  }
}

/**
 * migrate() は、適用済みの最新より古い日時の migration を飛ばす(並行する branch の migration が
 * 逆順に merge されると起きる)。適用後に編集された migration も、hash が変わるためここで見つかる。
 */
async function assertAllMigrationsApplied(db: NodePgDatabase) {
  const { rows } = await db.execute<{ hash: string }>(
    sql`SELECT hash FROM drizzle.__drizzle_migrations`
  )
  const applied = new Set(
    rows.map((row) => {
      return row.hash
    })
  )
  const unapplied = readMigrationFiles({ migrationsFolder: MIGRATIONS_FOLDER })
    .filter((migration) => {
      return !applied.has(migration.hash)
    })
    .map((migration) => {
      return migration.folderMillis
    })
  if (unapplied.length > 0) {
    throw new Error(
      `適用されていないか、適用後に編集された migration があります(drizzle/meta/_journal.json の when: ${unapplied.join(', ')})`
    )
  }
}

/**
 * migration の作り忘れと、0000_init が引き継いだ既存の table に列が欠けている場合を見つける。
 */
async function assertAllColumnsExist(db: NodePgDatabase) {
  const { rows } = await db.execute<{ name: string }>(
    sql`SELECT concat_ws('.', table_schema, table_name, column_name) AS name FROM information_schema.columns`
  )
  const existing = new Set(
    rows.map((row) => {
      return row.name
    })
  )
  const missing = Object.values(tables)
    .filter((value) => {
      return is(value, PgTable)
    })
    .flatMap((table) => {
      const { schema = 'public', name, columns } = getTableConfig(table)
      return columns.map((column) => {
        return `${schema}.${name}.${column.name}`
      })
    })
    .filter((column) => {
      return !existing.has(column)
    })
  if (missing.length > 0) {
    throw new Error(
      `src/tables.ts の列が DB にありません: ${missing.join(', ')}(migration の作り忘れか、引き継いだ既存の table に列が欠けています)`
    )
  }
}
