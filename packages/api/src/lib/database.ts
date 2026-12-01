import { createDb } from 'shared/src/db'
import { DATABASE } from '../config.js'

// 単一入口: adapter 結線は shared/src/db の createDb (サンプルファクトリ) に寄せる
export function createClient() {
  return createDb(DATABASE.url)
}
