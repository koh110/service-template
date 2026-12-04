import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// workspace quality gate の機械検査 (service-template issue #44)。
// workspace 一覧の single source of truth は root package.json の workspaces 定義。
// required / optional script の宣言は policy/workspace-quality.json。
// required script の欠落・empty / no-op・CI workflow から到達不能な workspace・
// root verify の --workspaces 欠落を検出する。skip は policy で明示 optional 宣言した
// script だけ許可する (empty script による silent skip を required では検出)。
// 検出時は exit 1 (warn フェーズでは CI 側の continue-on-error で merge を止めない)。

export type WorkspaceQualityFinding = { file: string; message: string }

type PolicyWorkspaceEntry = {
  kind?: string
  required?: string[]
  optional?: string[]
}

type PolicyFile = {
  workspaces?: Record<string, PolicyWorkspaceEntry>
}

type RootPackageJson = {
  workspaces?: string[]
  scripts?: Record<string, string>
}

type WorkspacePackageJson = {
  name?: string
  scripts?: Record<string, string>
}

// 明示的な no-op 相当の script 本体。空文字・echo / exit / true / : だけの手抜きを
// 「検査されているが見せかけ」状態として検出する。
const noopPatterns = [
  /^echo(\s|$)/,
  /^exit\s+\d+$/,
  /^true$/,
  /^:$/,
  /^node\s+-e\s+["'][^"']*["']$/
]

function isNoopScript(script: string): boolean {
  const trimmed = script.trim()
  if (trimmed === '') {
    return true
  }
  return noopPatterns.some((pattern) => {
    return pattern.test(trimmed)
  })
}

// root package.json の workspaces 定義から workspace 一覧を展開する
// ("packages/*" のような glob は 1 段階の directory 展開として扱う)。
export function listWorkspaces(repoRoot: string): { dirName: string; relPkgPath: string }[] {
  const rootPkg: RootPackageJson = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const found: { dirName: string; relPkgPath: string }[] = []
  for (const entry of rootPkg.workspaces ?? []) {
    if (entry.endsWith('/*')) {
      const relBase = entry.slice(0, -2)
      const absBase = join(repoRoot, relBase)
      if (!existsSync(absBase)) {
        continue
      }
      for (const dirEntry of readdirSync(absBase, { withFileTypes: true })) {
        if (!dirEntry.isDirectory()) {
          continue
        }
        const relPkgPath = join(relBase, dirEntry.name, 'package.json')
        if (existsSync(join(repoRoot, relPkgPath))) {
          found.push({ dirName: dirEntry.name, relPkgPath })
        }
      }
      continue
    }
    const relPkgPath = join(entry, 'package.json')
    if (existsSync(join(repoRoot, relPkgPath))) {
      const segments = entry.split('/')
      found.push({ dirName: segments[segments.length - 1] ?? entry, relPkgPath })
    }
  }
  return found
}

export function checkWorkspaceQuality(repoRoot: string): {
  findings: WorkspaceQualityFinding[]
  exitCode: number
} {
  const findings: WorkspaceQualityFinding[] = []
  const rootPkg: RootPackageJson = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))

  const policyPath = join(repoRoot, 'policy', 'workspace-quality.json')
  if (!existsSync(policyPath)) {
    findings.push({
      file: 'policy/workspace-quality.json',
      message: 'workspace quality policy が未作成: required script の検査を実行できない'
    })
    return { findings, exitCode: 1 }
  }
  const policy: PolicyFile = JSON.parse(readFileSync(policyPath, 'utf8'))
  const policyEntries = policy.workspaces ?? {}
  const workspaces = listWorkspaces(repoRoot)
  const workspaceNames = new Set(
    workspaces.map((w) => {
      return w.dirName
    })
  )

  // policy 側の手書き list が実 workspace とズレたら検出 (single source of truth 防止)
  for (const [policyName, entry] of Object.entries(policyEntries)) {
    if (!workspaceNames.has(policyName)) {
      findings.push({
        file: 'policy/workspace-quality.json',
        message: `policy entry に対応する workspace が存在しない: ${policyName} (kind=${entry.kind ?? 'unknown'})`
      })
    }
  }

  for (const { dirName, relPkgPath } of workspaces) {
    const entry = policyEntries[dirName]
    if (!entry) {
      findings.push({
        file: relPkgPath,
        message: `workspace quality policy 未宣言: ${dirName} (policy/workspace-quality.json に kind と required を宣言してください)`
      })
      continue
    }
    const pkg: WorkspacePackageJson = JSON.parse(readFileSync(join(repoRoot, relPkgPath), 'utf8'))
    const scripts = pkg.scripts ?? {}
    for (const scriptName of entry.required ?? []) {
      const value = scripts[scriptName]
      if (value === undefined) {
        findings.push({
          file: relPkgPath,
          message: `required quality script 欠落: ${scriptName} (workspace ${dirName}, kind=${entry.kind ?? 'unknown'})`
        })
      } else if (isNoopScript(value)) {
        findings.push({
          file: relPkgPath,
          message: `required quality script が no-op: ${scriptName} = "${value}" (workspace ${dirName})`
        })
      }
    }
  }

  // CI coverage: workflow 本文が workspace を到達可能に参照しているか
  const workflowsDir = join(repoRoot, '.github', 'workflows')
  const workflowTexts: string[] = []
  if (existsSync(workflowsDir)) {
    for (const name of readdirSync(workflowsDir)) {
      if (/\.(ya?ml)$/.test(name)) {
        workflowTexts.push(readFileSync(join(workflowsDir, name), 'utf8'))
      }
    }
  }
  for (const dirName of workspaceNames) {
    const covered = workflowTexts.some((text) => {
      return (
        text.includes(`WORKSPACE_NAME: ${dirName}`) ||
        text.includes(`-w ${dirName}`) ||
        text.includes(`packages/${dirName}/`)
      )
    })
    if (!covered) {
      findings.push({
        file: '.github/workflows',
        message: `CI coverage なし: workspace ${dirName} を参照する workflow が存在しない`
      })
    }
  }

  // root verify は全 workspace を --workspaces で横断実行する
  for (const gate of ['lint', 'test']) {
    const value = rootPkg.scripts?.[gate]
    if (!value || !value.includes('--workspaces')) {
      findings.push({
        file: 'package.json',
        message: `root verify の ${gate} が --workspaces で全 workspace を実行しない`
      })
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printWorkspaceQualityFindings(result: {
  findings: WorkspaceQualityFinding[]
  exitCode: number
}): void {
  if (result.findings.length === 0) {
    console.log('workspace quality: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`workspace quality: findings ${result.findings.length}`)
}
