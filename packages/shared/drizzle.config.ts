import { defineConfig } from 'drizzle-kit'

// migration の生成と検査にだけ使う。DB への適用は src/migrate.ts で行うため、接続情報は持たない。
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/tables.ts',
  out: './drizzle'
})
