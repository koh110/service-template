import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkSeedStructure } from './check-seed-structure.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `seed-structure-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const compliantSeed = `import { randomUUID } from 'node:crypto'
import type * as tables from 'shared/src/tables'

export function createUserSeed(
  seed: Partial<typeof tables.user.$inferSelect>,
  prefix: string = ''
) {
  const random = randomUUID()

  return {
    name: seed.name ? \`\${prefix}_\${seed.name}\` : \`\${prefix}_\${random}\`
  } satisfies Omit<typeof tables.user.$inferSelect, 'id'>
}
`

const compliantIndex = `export { createUserSeed } from './user.js'
`

test('compliant: 規約どおりの seeds 構成なら検出なし', () => {
  const root = fixture('compliant', {
    'packages/api/test/seeds/user.ts': compliantSeed,
    'packages/api/test/seeds/index.ts': compliantIndex,
    'packages/api/test/util.ts': 'export function cleanup(db: unknown) {\n  return db\n}\n'
  })
  const result = checkSeedStructure(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('no seeds dir: test/seeds が無い workspace はスキップ', () => {
  const root = fixture('noseeds', {
    'packages/task/test/setup.ts': 'export const x = 1\n'
  })
  const result = checkSeedStructure(root)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

test('default export は検出', () => {
  const root = fixture('default', {
    'packages/api/test/seeds/user.ts': compliantSeed + '\nexport default createUserSeed\n',
    'packages/api/test/seeds/index.ts': compliantIndex
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /default export/)
})

test('barrel 未 re-export は検出', () => {
  const root = fixture('barrel', {
    'packages/api/test/seeds/user.ts': compliantSeed,
    'packages/api/test/seeds/index.ts': "export { somethingElse } from './other.js'\n"
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /index.ts から re-export/)
})

test('index.ts 欠落は検出', () => {
  const root = fixture('noindex', {
    'packages/api/test/seeds/user.ts': compliantSeed
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /barrel/)
})

test('signature 違反(第 1 引数が seed Partial 形式で無い)は検出', () => {
  const root = fixture('sig', {
    'packages/api/test/seeds/user.ts': `export function createUserSeed(name: string) {
  return { name } satisfies Omit<typeof tables.user.$inferSelect, 'id'>
}
`,
    'packages/api/test/seeds/index.ts': compliantIndex
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /第 1 引数/)
})

test('satisfies 欠落は検出', () => {
  const root = fixture('satisfies', {
    'packages/api/test/seeds/user.ts': `export function createUserSeed(
  seed: Partial<typeof tables.user.$inferSelect>,
  prefix: string = ''
) {
  return { name: seed.name }
}
`,
    'packages/api/test/seeds/index.ts': compliantIndex
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /satisfies/)
})

test('satisfies の table 不一致は検出', () => {
  const root = fixture('modelmismatch', {
    'packages/api/test/seeds/user.ts': `export function createUserSeed(
  seed: Partial<typeof tables.user.$inferSelect>,
  prefix: string = ''
) {
  return { name: seed.name } satisfies Omit<typeof tables.session.$inferSelect, 'id'>
}
`,
    'packages/api/test/seeds/index.ts': compliantIndex
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /不一致/)
})

test('ファイル名と table 不一致は検出', () => {
  const root = fixture('filename', {
    'packages/api/test/seeds/users.ts': compliantSeed,
    'packages/api/test/seeds/index.ts': compliantIndex
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /ファイル名/)
})

test('factory 無し seed ファイルは検出', () => {
  const root = fixture('nofactory', {
    'packages/api/test/seeds/user.ts': 'const helper = 1\nexport { helper }\n',
    'packages/api/test/seeds/index.ts': compliantIndex
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /export function/)
})

test('test/seeds 以外の factory pattern は配置違反として検出', () => {
  const root = fixture('misplaced', {
    'packages/api/test/seeds/user.ts': compliantSeed,
    'packages/api/test/seeds/index.ts': compliantIndex,
    'packages/api/test/inline-seed.ts': `import type * as tables from 'shared/src/tables'

export function makeUserInline(seed: Partial<typeof tables.user.$inferSelect>) {
  return { name: seed.name } satisfies Omit<typeof tables.user.$inferSelect, 'id'>
}
`
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 1)
  assert.match(result.findings[0]?.message ?? '', /test\/seeds\/ 以外/)
})

test('index.ts 内の default export / factory 定義は検出', () => {
  const root = fixture('badindex', {
    'packages/api/test/seeds/user.ts': compliantSeed,
    'packages/api/test/seeds/index.ts': `export { createUserSeed } from './user.js'
export function makeInline() {
  return 1
}
export default {}
`
  })
  const result = checkSeedStructure(root)
  assert.equal(result.findings.length, 2)
  const messages = result.findings
    .map((f) => {
      return f.message
    })
    .join('\n')
  assert.match(messages, /default export/)
  assert.match(messages, /factory を定義/)
})
