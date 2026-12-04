import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// task 構造規約の filesystem checker(issue #29)。
// 基準: 1タスク = 1ディレクトリ(src/tasks/<task>/index.ts)、command 登録と
// task directory の 1:1 対応、src/index.ts からの遅延 import(await import)。
export type TaskStructureFinding = {
  file: string
  message: string
}

export type TaskStructureResult = {
  findings: TaskStructureFinding[]
  exitCode: number
}

const TASK_ENTRY = 'packages/task/src/index.ts'
const TASKS_DIR = 'packages/task/src/tasks'

export function checkTaskStructure(repoRoot: string): TaskStructureResult {
  const findings: TaskStructureFinding[] = []
  const entryPath = join(repoRoot, TASK_ENTRY)
  const tasksPath = join(repoRoot, TASKS_DIR)

  if (!existsSync(entryPath)) {
    findings.push({ file: TASK_ENTRY, message: 'task entrypoint が見つからない' })
    return { findings, exitCode: 1 }
  }
  if (!existsSync(tasksPath)) {
    findings.push({ file: TASKS_DIR, message: 'src/tasks/ ディレクトリが見つからない' })
    return { findings, exitCode: 1 }
  }

  const entries = readdirSync(tasksPath, { withFileTypes: true })
  const taskDirs = entries
    .filter((e) => {
      return e.isDirectory()
    })
    .map((e) => {
      return e.name
    })

  // R1: 1タスク = 1ディレクトリ(直下 file を許さない)
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.ts')) {
      findings.push({
        file: `${TASKS_DIR}/${entry.name}`,
        message: '1タスク=1ディレクトリ規約違反: src/tasks/<name>/index.ts へ移動する'
      })
    }
  }

  // R2: task directory は index.ts を持つ
  for (const dir of taskDirs) {
    if (!existsSync(join(tasksPath, dir, 'index.ts'))) {
      findings.push({
        file: `${TASKS_DIR}/${dir}`,
        message: 'task directory に index.ts がない'
      })
    }
  }

  const entrySrc = readFileSync(entryPath, 'utf8')

  // R3: task 実装への static import は遅延 import 規約違反
  for (const match of entrySrc.matchAll(/^import\s[^\n]*?from\s+'\.\/tasks\/([^']+)'/gm)) {
    findings.push({
      file: TASK_ENTRY,
      message: `static import './tasks/${match[1]}' は遅延 import 規約違反: switch 内で await import() を使う`
    })
  }

  const commands: string[] = []
  for (const match of entrySrc.matchAll(/case\s+'([^']+)'/g)) {
    const command = match[1]
    if (command !== undefined) {
      commands.push(command)
    }
  }
  const dynamicImports: string[] = []
  for (const match of entrySrc.matchAll(/await\s+import\('\.\/tasks\/([^']+)'\)/g)) {
    const importedPath = match[1]
    if (importedPath !== undefined) {
      dynamicImports.push(importedPath)
    }
  }

  // R4: command ごとに directory と directory entry の遅延 import を要求
  for (const command of commands) {
    if (!taskDirs.includes(command)) {
      findings.push({
        file: TASK_ENTRY,
        message: `command '${command}' に対応する task directory src/tasks/${command}/ がない`
      })
    }
    if (!dynamicImports.includes(`${command}/index.js`)) {
      findings.push({
        file: TASK_ENTRY,
        message: `command '${command}' の task 実装が './tasks/${command}/index.js' の遅延 import で読み込まれていない`
      })
    }
  }

  // R5: directory への import は directory entry 形式でなければならない
  for (const imported of dynamicImports) {
    if (!imported.endsWith('/index.js')) {
      findings.push({
        file: TASK_ENTRY,
        message: ` './tasks/${imported}' は directory entry 形式('./<task>/index.js')でない`
      })
    }
  }

  // R6: orphaned task directory(command 未登録)
  for (const dir of taskDirs) {
    if (!commands.includes(dir)) {
      findings.push({
        file: `${TASKS_DIR}/${dir}`,
        message: `task directory '${dir}' に対応する command 登録が src/index.ts にない`
      })
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printTaskStructureFindings(result: {
  findings: TaskStructureFinding[]
  exitCode: number
}): void {
  if (result.findings.length === 0) {
    console.log('task structure: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`task structure: findings ${result.findings.length}`)
}
