import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const NORMATIVE_WORDING = /必ず|禁止|しない|に限る|\b(?:must|never|required)\b/i
const POLICY_ID = /\[([A-Z][A-Z0-9]*-\d{3})\]/g
const POLICY_ID_FORMAT = /^[A-Z][A-Z0-9]*-\d{3}$/

type PolicyCatalog = {
  policies?: { id?: string; checker?: string }[]
}

type RootPackageJson = {
  scripts?: Record<string, string>
}

export type PolicyCoverageFinding = {
  file: string
  line: number
  message: string
}

export type PolicyCoverageResult = {
  findings: PolicyCoverageFinding[]
  exitCode: number
}

function scriptRunsRootScript(
  scripts: Record<string, string>,
  entryScript: string,
  targetScript: string
): boolean {
  const visited = new Set<string>()
  const pending = [entryScript]
  while (pending.length > 0) {
    const scriptName = pending.pop()
    if (scriptName === undefined || visited.has(scriptName)) {
      continue
    }
    if (scriptName === targetScript) {
      return true
    }
    visited.add(scriptName)
    const script = scripts[scriptName] ?? ''
    for (const match of script.matchAll(/\bnpm\s+run\s+([\w:-]+)/g)) {
      const referencedScript = match[1]
      if (referencedScript !== undefined) {
        pending.push(referencedScript)
      }
    }
  }
  return false
}

export function checkPolicyCoverage(repoRoot: string): PolicyCoverageResult {
  const findings: PolicyCoverageFinding[] = []
  const catalogPath = join(repoRoot, 'policy', 'catalog.json')
  const catalog: PolicyCatalog = existsSync(catalogPath)
    ? JSON.parse(readFileSync(catalogPath, 'utf8'))
    : {}
  const rootPackagePath = join(repoRoot, 'package.json')
  const rootPackage: RootPackageJson = existsSync(rootPackagePath)
    ? JSON.parse(readFileSync(rootPackagePath, 'utf8'))
    : {}
  const rootScripts = rootPackage.scripts ?? {}
  const viteConfigPath = join(repoRoot, 'vite.config.ts')
  const viteConfig = existsSync(viteConfigPath) ? readFileSync(viteConfigPath, 'utf8') : ''
  const configuredLintRules = new Set(
    Array.from(
      viteConfig.matchAll(
        /['"]([^'"]+)['"]\s*:\s*(?:['"](?:error|warn|2|1)['"]|\[\s*['"](?:error|warn|2|1)['"])/g
      ),
      (match) => {
        return match[1]
      }
    ).filter((rule) => {
      return rule !== undefined
    })
  )
  const catalogCheckers = new Set(
    (catalog.policies ?? []).map((policy) => {
      return policy.checker
    })
  )
  for (const scriptName of Object.keys(rootScripts)) {
    if (scriptName.startsWith('static-analysis:')) {
      const checker = `script:${scriptName}`
      if (!catalogCheckers.has(checker)) {
        findings.push({
          file: 'policy/catalog.json',
          line: 1,
          message: `executable checkerがcatalogに未登録: ${checker}`
        })
      }
    }
  }
  for (const rule of configuredLintRules) {
    if (
      (rule.startsWith('coding-style/') || rule.startsWith('api-contract/')) &&
      !catalogCheckers.has(`lint:${rule}`)
    ) {
      findings.push({
        file: 'policy/catalog.json',
        line: 1,
        message: `executable checkerがcatalogに未登録: lint:${rule}`
      })
    }
  }
  for (const policy of catalog.policies ?? []) {
    const checker = policy.checker ?? ''
    if (checker.startsWith('script:')) {
      const scriptName = checker.slice('script:'.length)
      if (rootScripts[scriptName] === undefined) {
        findings.push({
          file: 'policy/catalog.json',
          line: 1,
          message: `catalog checkerが存在しない: ${checker}`
        })
      } else if (!scriptRunsRootScript(rootScripts, 'verify', scriptName)) {
        findings.push({
          file: 'package.json',
          line: 1,
          message: `verifyに含まれない: ${checker}`
        })
      }
    } else if (checker.startsWith('lint:')) {
      const rule = checker.slice('lint:'.length)
      if (!configuredLintRules.has(rule)) {
        findings.push({
          file: 'policy/catalog.json',
          line: 1,
          message: `catalog checkerが存在しない: ${checker}`
        })
      } else if (!scriptRunsRootScript(rootScripts, 'verify', 'lint')) {
        findings.push({
          file: 'package.json',
          line: 1,
          message: `verifyに含まれない: ${checker}`
        })
      }
    } else {
      findings.push({
        file: 'policy/catalog.json',
        line: 1,
        message: `catalog checkerが存在しない: ${checker || policy.id || 'unknown'}`
      })
    }
  }
  const policyIds = new Set<string>()
  for (const policy of catalog.policies ?? []) {
    if (policy.id === undefined || !POLICY_ID_FORMAT.test(policy.id)) {
      findings.push({
        file: 'policy/catalog.json',
        line: 1,
        message: `invalid policy ID: ${policy.id ?? '(missing)'}`
      })
    } else if (policyIds.has(policy.id)) {
      findings.push({
        file: 'policy/catalog.json',
        line: 1,
        message: `duplicate policy ID: ${policy.id}`
      })
    } else {
      policyIds.add(policy.id)
    }
  }
  const referencedPolicyIds = new Set<string>()
  const docFiles = ['AGENTS.md']
  const agentsDir = join(repoRoot, 'agents')
  if (existsSync(agentsDir)) {
    for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md')) {
        docFiles.push(`agents/${entry.name}`)
      }
    }
  }

  for (const file of docFiles) {
    const filePath = join(repoRoot, file)
    if (!existsSync(filePath)) {
      continue
    }
    const lines = readFileSync(filePath, 'utf8').split('\n')
    let codeFence: { marker: string; length: number } | undefined
    lines.forEach((line, index) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
      if (fenceMatch !== null) {
        const marker = fenceMatch[1] ?? ''
        if (codeFence === undefined) {
          codeFence = { marker: marker[0] ?? '', length: marker.length }
        } else if (marker.startsWith(codeFence.marker) && marker.length >= codeFence.length) {
          codeFence = undefined
        }
        return
      }
      if (codeFence !== undefined) {
        return
      }
      const contentLine = line.replace(/(`+)[\s\S]*?\1/g, '').replace(/<!--.*?-->/g, '')
      const previousLine = index > 0 ? (lines[index - 1] ?? '') : ''
      const referencedIds = Array.from(contentLine.matchAll(POLICY_ID), (match) => {
        return match[1]
      }).filter((id) => {
        return id !== undefined
      })
      for (const id of referencedIds) {
        if (policyIds.has(id)) {
          referencedPolicyIds.add(id)
        } else {
          findings.push({
            file,
            line: index + 1,
            message: `unknown policy ID: ${id}`
          })
        }
      }
      const hasHumanOnlyAnnotation =
        line.includes('<!-- policy: human-only -->') ||
        previousLine.trim() === '<!-- policy: human-only -->'
      const hasKnownPolicyId = referencedIds.some((id) => {
        return policyIds.has(id)
      })
      if (
        NORMATIVE_WORDING.test(contentLine) &&
        !hasHumanOnlyAnnotation &&
        !hasKnownPolicyId &&
        referencedIds.length === 0
      ) {
        findings.push({
          file,
          line: index + 1,
          message: 'normative rule に policy ID または human-only annotation が必要'
        })
      }
    })
  }
  for (const policy of catalog.policies ?? []) {
    if (policy.id !== undefined && !referencedPolicyIds.has(policy.id)) {
      findings.push({
        file: 'policy/catalog.json',
        line: 1,
        message: `orphan policy: ${policy.id}`
      })
    }
  }

  return { findings, exitCode: 0 }
}

export function printPolicyCoverage(result: PolicyCoverageResult): void {
  if (result.findings.length === 0) {
    console.log('policy coverage: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}:${finding.line}: ${finding.message}`)
  }
  console.log(`policy coverage: findings ${result.findings.length}`)
}
