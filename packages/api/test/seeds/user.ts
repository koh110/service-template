import { randomUUID } from 'node:crypto'
import type * as tables from 'shared/src/tables'

export function createUserSeed(
  seed: Partial<typeof tables.user.$inferSelect>,
  prefix: string = ''
) {
  const random = randomUUID()
  const now = new Date()

  return {
    name: seed.name ? `${prefix}_${seed.name}` : `${prefix}_${random}`,
    created_at: seed.created_at ?? now,
    updated_at: seed.updated_at ?? now
  } satisfies Omit<typeof tables.user.$inferSelect, 'id'>
}
