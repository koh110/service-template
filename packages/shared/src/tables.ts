import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'

// DB の table 定義。変更したら `npm run db-generate -w shared` で migration を作る
// (agents/drizzle-guidelines.md 参照)。
//
// 日時の既定値は DB の now() に任せず、アプリ側の $defaultFn で入れる。timestamp 型は
// timezone を持たないため、now() は session の timezone の時刻になり、UTC として読む
// アプリ側の値とずれる(JST の session で 9 時間)。

function currentTime() {
  return new Date()
}

export const user = pgTable('user', {
  id: serial().primaryKey(),
  name: text().notNull(),
  created_at: timestamp({ precision: 3 }).notNull().defaultNow().$defaultFn(currentTime),
  updated_at: timestamp({ precision: 3 }).notNull().$defaultFn(currentTime).$onUpdate(currentTime)
})
