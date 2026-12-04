import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkTaskStructure } from './check-task-structure.ts'

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `task-structure-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const compliantEntry = `
switch (command) {
  case 'migrate': {
    const { migrate } = await import('./tasks/migrate/index.js')
    await migrate()
    break
  }
  case 'hello': {
    const { hello } = await import('./tasks/hello/index.js')
    await hello()
    break
  }
  default:
    throw new Error(\`unknown task: \${command}\`)
}
`

const compliant = fixture('compliant', {
  'packages/task/src/index.ts': compliantEntry,
  'packages/task/src/tasks/migrate/index.ts': 'export async function migrate() {}\n',
  'packages/task/src/tasks/hello/index.ts': 'export async function hello() {}\n',
  'packages/task/src/tasks/hello/index.test.ts': 'export {}\n',
  // 責務分解の例: index 以外の file は directory 内なら許容
  'packages/task/src/tasks/hello/db.ts': 'export {}\n'
})

test('規約どおりの directory 構成・command 登録・遅延 import では findings 0', () => {
  const result = checkTaskStructure(compliant)
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
})

const broken = fixture('broken', {
  // R1: 直下 file
  'packages/task/src/tasks/legacy.ts': 'export async function legacy() {}\n',
  // R2: index.ts 缺失
  'packages/task/src/tasks/nodb/index.txt': 'placeholder\n',
  // R6: orphaned directory(hello に対応する command がない)
  'packages/task/src/tasks/hello/index.ts': 'export async function hello() {}\n',
  // R4: directory  lacking / directory entry でない import
  'packages/task/src/tasks/migrate/index.ts': 'export async function migrate() {}\n',
  'packages/task/src/index.ts': `
import { legacy } from './tasks/legacy.js'

switch (command) {
  case 'migrate': {
    const { migrate } = await import('./tasks/migrate.js')
    await migrate()
    break
  }
  case 'ghost': {
    await legacy()
    break
  }
  default:
    throw new Error(\`unknown task: \${command}\`)
}
`
})

test('直下 file・index 缺失・command 不整合・static import・directory entry でない import を検出する', () => {
  const result = checkTaskStructure(broken)
  const messages = result.findings
    .map((f) => {
      return f.message
    })
    .join('\n')

  assert.ok(messages.includes('1タスク=1ディレクトリ規約違反'))
  assert.ok(messages.includes('task directory に index.ts がない'))
  assert.ok(messages.includes('static import'))
  assert.ok(messages.includes("command 'ghost' に対応する task directory"))
  assert.ok(messages.includes("command 'migrate' の task 実装が './tasks/migrate/index.js'"))
  assert.ok(messages.includes('directory entry 形式'))
  assert.ok(messages.includes("task directory 'hello' に対応する command 登録"))
  assert.equal(result.exitCode, 1)
})

test('entrypoint / tasks dir 欠落は即失敗になる', () => {
  const empty = fixture('empty', { 'package.json': '{}' })
  const result = checkTaskStructure(empty)
  assert.equal(result.findings.length, 1)
  assert.equal(result.exitCode, 1)
})
