import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// package 変更時の CI path filter 整合検査 (service-template issue #36)。
// 各 package CI workflow は jobs: の直前に構造化コメント `# x-ci-triggers: ...` で期待値
// (package / deps / repoInputs) を宣言し、checker は同一 file の `on: push / pull_request`
// の `paths:` と突合する。コメントなので Actions runtime / actionlint / zizmor には無視される。
// 検査内容:
// 1. packages/ 直下 package がちょうど 1 つの workflow で x-ci-triggers 宣言される
// 2. 宣言 workflow の push / pull_request 双方の paths: が self・自 package・依存 package・
//    repoInputs をカバーする (trigger に paths filter が無い場合は常時実行なので合格)
// 3. repoInputs 宣言は全宣言 workflow で一致する
// 検出時は exit 1。static-analysis の ci triggers consistency job は error gate として merge を止める。

export type CiTriggerFinding = { file: string; message: string }

export type CiTriggersMeta = {
  pkg: string
  deps: string[]
  repoInputs: string[]
}

type WorkflowTriggers = {
  push?: { paths: string[] | null }
  pull_request?: { paths: string[] | null }
}

// `on:` block からの trigger / paths 抽出。paths filter が無い trigger は常時実行 (paths: null)。
export function parseWorkflowTriggers(text: string): WorkflowTriggers {
  const triggers: WorkflowTriggers = {}
  let inOnBlock = false
  let current: 'push' | 'pull_request' | null = null
  let collectingPaths = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine ?? ''
    if (!inOnBlock) {
      if (line.startsWith('on:')) {
        inOnBlock = true
      }
      continue
    }
    if (/^\S/.test(line)) {
      break
    }
    const triggerMatch = /^  (push|pull_request):/.exec(line)
    const triggerName = triggerMatch?.[1]
    if (triggerName === 'push' || triggerName === 'pull_request') {
      current = triggerName
      triggers[current] = { paths: null }
      collectingPaths = false
      continue
    }
    if (!current) {
      continue
    }
    if (line.startsWith('    paths:')) {
      triggers[current] = { paths: [] }
      collectingPaths = true
      continue
    }
    if (collectingPaths) {
      const item = /^      - (.+)$/.exec(line)
      const value = item?.[1]
      if (value !== undefined) {
        triggers[current]?.paths?.push(value.trim().replace(/^['"]|['"]$/g, ''))
        continue
      }
      collectingPaths = false
    }
  }
  return triggers
}

function unquote(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '')
}

// `# x-ci-triggers:` 宣言コメントの抽出。形式:
// `# x-ci-triggers: package=<name> deps=[a, b] repoInputs=[x, y]`
// (workflow file 内 comment。Actions 系 tooling には無視される)
export function parseCiTriggersMeta(text: string): CiTriggersMeta | null {
  const line = text.split('\n').find((l) => {
    return l.startsWith('# x-ci-triggers:')
  })
  if (!line) {
    return null
  }
  const pkg = /(?:^|\s)package=(\S+)/.exec(line)?.[1]
  const deps = /(?:^|\s)deps=\[([^\]]*)\]/.exec(line)
  const inputs = /(?:^|\s)repoInputs=\[([^\]]*)\]/.exec(line)
  if (!pkg || !deps || !inputs) {
    return null
  }
  const toList = (raw: string): string[] => {
    return raw
      .split(',')
      .map((item) => {
        return unquote(item)
      })
      .filter((item) => {
        return item.length > 0
      })
  }
  return { pkg, deps: toList(deps[1] ?? ''), repoInputs: toList(inputs[1] ?? '') }
}

export function checkCiTriggers(repoRoot: string): {
  findings: CiTriggerFinding[]
  exitCode: number
} {
  const findings: CiTriggerFinding[] = []
  const workflowsDir = join(repoRoot, '.github', 'workflows')
  if (!existsSync(workflowsDir)) {
    findings.push({
      file: '.github/workflows',
      message: 'workflow directory が存在しない: path filter 整合を検査できない'
    })
    return { findings, exitCode: 1 }
  }
  const workflowNames = readdirSync(workflowsDir).filter((name) => {
    return name.endsWith('.yml') || name.endsWith('.yaml')
  })

  // package ごとにちょうど 1 宣言。malformed・重複を検出。
  const declared = new Map<string, { name: string; meta: CiTriggersMeta }>()
  for (const name of workflowNames) {
    const text = readFileSync(join(workflowsDir, name), 'utf8')
    if (!text.includes('x-ci-triggers:')) {
      continue
    }
    const meta = parseCiTriggersMeta(text)
    if (!meta) {
      findings.push({
        file: `.github/workflows/${name}`,
        message: 'x-ci-triggers 宣言が不正: package / deps / repoInputs が必要'
      })
      continue
    }
    const existing = declared.get(meta.pkg)
    if (existing) {
      findings.push({
        file: `.github/workflows/${name}`,
        message: `x-ci-triggers 宣言の重複: package ${meta.pkg} (${existing.name} で宣言済み)`
      })
      continue
    }
    declared.set(meta.pkg, { name, meta })
  }

  // packages/ 直下 package は workflow へ宣言必須。
  const packagesDir = join(repoRoot, 'packages')
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !declared.has(entry.name)) {
        findings.push({
          file: '.github/workflows',
          message: `package へ x-ci-triggers を宣言する workflow が無い: ${entry.name}`
        })
      }
    }
  }

  // repoInputs 宣言は全宣言 workflow で一致必須。
  const first = declared.values().next().value
  if (first) {
    const canonical = JSON.stringify(first.meta.repoInputs)
    for (const [pkg, decl] of declared) {
      if (JSON.stringify(decl.meta.repoInputs) !== canonical) {
        findings.push({
          file: `.github/workflows/${decl.name}`,
          message: `repoInputs 宣言不一致: package ${pkg} は他 workflow と異なる`
        })
      }
    }
  }

  // 宣言された期待 path の paths: カバーを push / pull_request 双方で検査。
  for (const [pkg, decl] of declared) {
    const fileLabel = `.github/workflows/${decl.name}`
    const triggers = parseWorkflowTriggers(readFileSync(join(workflowsDir, decl.name), 'utf8'))
    const expected = [
      fileLabel,
      `packages/${pkg}/**`,
      ...decl.meta.deps.map((dep) => {
        return `packages/${dep}/**`
      }),
      ...decl.meta.repoInputs
    ]
    for (const trigger of ['push', 'pull_request'] as const) {
      const triggerDecl = triggers[trigger]
      if (!triggerDecl) {
        findings.push({
          file: fileLabel,
          message: `trigger 欠落: package ${pkg} の ${decl.name} に ${trigger} が無い`
        })
        continue
      }
      if (triggerDecl.paths === null) {
        continue
      }
      for (const path of expected) {
        if (!triggerDecl.paths.includes(path)) {
          findings.push({
            file: fileLabel,
            message: `path filter 欠落 (${trigger}): package ${pkg} に '${path}' が無い (依存・repository input・self のいずれか)`
          })
        }
      }
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printCiTriggerFindings(result: {
  findings: CiTriggerFinding[]
  exitCode: number
}): void {
  if (result.findings.length === 0) {
    console.log('ci triggers: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`ci triggers: findings ${result.findings.length}`)
}
