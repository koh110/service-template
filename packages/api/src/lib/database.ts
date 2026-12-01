import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from 'shared/src/prisma'
import { DATABASE } from '../config.js'

export function createClient() {
  const adapter = new PrismaPg({ connectionString: DATABASE.url })
  return new PrismaClient({ adapter })
}
