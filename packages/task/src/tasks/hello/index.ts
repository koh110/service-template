import * as tables from 'shared/src/tables'

// DI パターンのデモ。dbClient は最小限の形(必要なメソッドのみ)で受け取るため、
// テストでは実 DB や Drizzle の client 全体をモックする必要がない。
export type HelloDbClient = {
  $count: (table: typeof tables.user) => Promise<number>
}

export async function hello({ dbClient, name }: { dbClient: HelloDbClient; name: string }) {
  const count = await dbClient.$count(tables.user)
  return `Hello, ${name}! There are ${count} user(s) in the database.`
}
