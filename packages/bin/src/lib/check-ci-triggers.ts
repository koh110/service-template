import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// package 変更時の CI path filter 整合検査 (service-template issue #36)。
// policy/ci-triggers.json が package 依存 graph と repository-wide input (repoInputs) を宣言し、
// 各 package の ci workflow が push / pull_request 双方で「self・自 package・依存 package・
// repoInputs」を path filter に持つことを検証する。tooling package は常時実行 workflow による
// coverage (coveredBy) で検査する。検出時は exit 1 (warn フェーズでは continue-on-error)。

export type CiTriggerFinding = { file: string; message: string }

type CiTriggerPackageEntry = {
  deps?: string[]
  ciWorkflow?: string
  coveredBy?: string[]
  note?: string
}

type CiTriggerPolicy = {
  repoInputs?: string[]
  packages?: Record<string, CiTriggerPackageEntry>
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

function expectedPathsFor(
  pkg: string,
  entry: CiTriggerPackageEntry,
  repoInputs: string[]
): string[] {
  const expected = [`.github/workflows/${entry.ciWorkflow}`, `packages/${pkg}/**`]
  for (const dep of entry.deps ?? []) {
    expected.push(`packages/${dep}/**`)
  }
  return expected.concat(repoInputs)
}

export function checkCiTriggers(repoRoot: string): {
  findings: CiTriggerFinding[]
  exitCode: number
} {
  const findings: CiTriggerFinding[] = []
  const policyPath = join(repoRoot, 'policy', 'ci-triggers.json')
  if (!existsSync(policyPath)) {
    findings.push({
      file: 'policy/ci-triggers.json',
      message: 'CI trigger policy が未作成: path filter 整合を検査できない'
    })
    return { findings, exitCode: 1 }
  }
  const policy: CiTriggerPolicy = JSON.parse(readFileSync(policyPath, 'utf8'))
  const repoInputs = policy.repoInputs ?? []
  const packages = policy.packages ?? {}
  const workflowsDir = join(repoRoot, '.github', 'workflows')

  const readWorkflow = (name: string): { text: string; triggers: WorkflowTriggers } | null => {
    const path = join(workflowsDir, name)
    if (!existsSync(path)) {
      return null
    }
    const text = readFileSync(path, 'utf8')
    return { text, triggers: parseWorkflowTriggers(text) }
  }

  for (const [pkg, entry] of Object.entries(packages)) {
    if (entry.ciWorkflow) {
      const wf = readWorkflow(entry.ciWorkflow)
      if (!wf) {
        findings.push({
          file: `.github/workflows/${entry.ciWorkflow}`,
          message: `package ${pkg} の ci workflow が存在しない: ${entry.ciWorkflow}`
        })
        continue
      }
      const expected = expectedPathsFor(pkg, entry, repoInputs)
      for (const trigger of ['push', 'pull_request'] as const) {
        const decl = wf.triggers[trigger]
        if (!decl) {
          findings.push({
            file: `.github/workflows/${entry.ciWorkflow}`,
            message: `trigger 欠落: package ${pkg} の ${entry.ciWorkflow} に ${trigger} が無い`
          })
          continue
        }
        if (decl.paths === null) {
          continue
        }
        const declared = new Set(decl.paths)
        for (const path of expected) {
          if (!declared.has(path)) {
            findings.push({
              file: `.github/workflows/${entry.ciWorkflow}`,
              message: `path filter 欠落 (${trigger}): package ${pkg} に '${path}' が無い (依存・repository input・self のいずれか)`
            })
          }
        }
      }
      continue
    }
    // coveredBy: 常時実行 workflow による tooling package coverage
    let covered = false
    let missingWorkflow = false
    for (const name of entry.coveredBy ?? []) {
      const wf = readWorkflow(name)
      if (!wf) {
        findings.push({
          file: `.github/workflows/${name}`,
          message: `coveredBy workflow が存在しない: package ${pkg} (声明 ${name})`
        })
        missingWorkflow = true
        continue
      }
      const alwaysOn = (['push', 'pull_request'] as const).some((trigger) => {
        const decl = wf.triggers[trigger]
        return decl !== undefined && decl.paths === null
      })
      if (alwaysOn && (wf.text.includes(`-w ${pkg}`) || wf.text.includes(`packages/${pkg}/`))) {
        covered = true
        break
      }
    }
    if (!covered && !missingWorkflow) {
      findings.push({
        file: '.github/workflows',
        message: `tooling package ${pkg} を常時実行 workflow が参照していない (coveredBy 声明: ${(entry.coveredBy ?? []).join(', ')})`
      })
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
