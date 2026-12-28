import type * as schema from 'shared/src/schema'
import * as tables from 'shared/src/tables'
import type { createClient } from '../../lib/database.js'
import { dateToUnixTimestampSec } from '../../lib/util.js'

type ListUserResponse =
  schema.paths['/api/user']['get']['responses']['200']['content']['application/json']
export async function listUser({
  dbClient
}: {
  dbClient: ReturnType<typeof createClient>
}): Promise<ListUserResponse> {
  const res = await dbClient
    .select({
      id: tables.user.id,
      name: tables.user.name,
      created_at: tables.user.created_at,
      updated_at: tables.user.updated_at
    })
    .from(tables.user)

  const user = res.map((e) => {
    return {
      id: e.id,
      name: e.name,
      created_at: dateToUnixTimestampSec(e.created_at),
      updated_at: dateToUnixTimestampSec(e.updated_at)
    } satisfies ListUserResponse['user'][number]
  })

  return {
    count: res.length,
    user
  }
}
