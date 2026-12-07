import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type RootPackageJson = {
  scripts?: Record<string, string>
}

export type VerifyWiringResult = {
  findings: string[]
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

export function checkVerifyWiring(repoRoot: string): VerifyWiringResult {
  const packagePath = join(repoRoot, 'package.json')
  const rootPackage: RootPackageJson = existsSync(packagePath)
    ? JSON.parse(readFileSync(packagePath, 'utf8'))
    : {}
  const scripts = rootPackage.scripts ?? {}
  const findings: string[] = []

  if (scripts.verify === undefined) {
    findings.push('root package.json must define verify')
    return { findings, exitCode: 1 }
  }

  const requiredScripts = new Set(['lint', 'test-lint-rules'])
  for (const scriptName of Object.keys(scripts)) {
    if (scriptName.startsWith('static-analysis:')) {
      requiredScripts.add(scriptName)
    }
  }

  for (const scriptName of requiredScripts) {
    if (scripts[scriptName] === undefined) {
      findings.push(`required root script is missing: ${scriptName}`)
    } else if (!scriptRunsRootScript(scripts, 'verify', scriptName)) {
      findings.push(`not reachable from npm run verify: ${scriptName}`)
    }
  }

  return { findings, exitCode: findings.length === 0 ? 0 : 1 }
}

export function printVerifyWiringFindings(result: VerifyWiringResult): void {
  for (const finding of result.findings) {
    console.log(`error verify wiring: ${finding}`)
  }
  console.log(`verify wiring: findings ${result.findings.length}`)
}
