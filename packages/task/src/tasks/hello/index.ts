// DI パターンのデモ。dbClient は最小限の形(必要なメソッドのみ)で受け取るため、
// テストでは実 DB や Prisma 8 の client 全体をモックする必要がない。
// Prisma 8 の ORM には collection の .count() terminal が無いため、
// index.ts 側で aggregate((a) => ({ count: a.count() })) に包んで渡す。
export type HelloDbClient = {
  countUsers: () => Promise<number>
}

export async function hello({ dbClient, name }: { dbClient: HelloDbClient; name: string }) {
  const count = await dbClient.countUsers()
  return `Hello, ${name}! There are ${count} user(s) in the database.`
}
