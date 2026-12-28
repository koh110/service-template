import { migrateDb } from './migrate.js'

// `npm run db-migrate` / `db-migrate:deploy` から実行する入口。
// 接続先は、ローカルでは bin/env.sh が、本番では実行環境が DATABASE_URL で渡す
const { DATABASE_URL } = process.env
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL is not defined')
}

await migrateDb(DATABASE_URL)
console.log('migration の適用が完了しました')
