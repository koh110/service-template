import { migrateDb } from 'shared/src/migrate'
import { logger } from '../../lib/logger/index.js'

export async function migrate({ url }: { url: string }) {
  await migrateDb(url)
  logger.log({ label: 'migrate', body: 'migration の適用が完了しました' })
}
