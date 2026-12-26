import { resolve } from 'node:path'
import { defineConfig, postgres17, postgresDriver, prisma7Schema } from '@prisma/orm-postgres/config'
import { definePrismaConfig } from '@prisma/cli-engine'

export default definePrismaConfig({
  orm: defineConfig({
    contract: prisma7Schema(resolve(import.meta.dirname, 'prisma/schema.prisma'), {
      requiredCapabilities: [...postgres17, ...postgresDriver]
    }),
    output: resolve(import.meta.dirname, 'src/generated/prisma8'),
    db: { connection: process.env.DATABASE_URL ?? '' }
  })
})
