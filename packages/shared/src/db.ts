import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

/**
 * Drizzle の client を作る単一入口。接続文字列は、env を知る呼び出し側(api / task の config、
 * test の globalSetup 等)から渡す。shared は env を読まない。
 * 使い終わったら `$client.end()` で接続を閉じる。
 */
export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString })

  // 接続が切れると pg は error event を出し、listener が無いと process ごと落ちる。
  // pool の listener は待機中の接続、client の listener は transaction で使用中の接続のためのもの
  // (drizzle の transaction() は listener を付けない)。
  pool.on('error', ignoreConnectionError)
  pool.on('connect', (client) => {
    client.on('error', ignoreConnectionError)
  })

  return drizzle({ client: pool })
}

/**
 * 切れた接続は pool から外れて次の query で作り直され、実行中の query は別途 reject される。
 * そのため event の側で行うことは無い。
 */
function ignoreConnectionError() {}
