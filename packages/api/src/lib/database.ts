import { createDb } from 'shared/src/db'
import { DATABASE } from '../config.js'

// 単一入口: 接続の設定は shared/src/db の createDb に寄せる
export function createClient() {
  return createDb(DATABASE.url)
}
