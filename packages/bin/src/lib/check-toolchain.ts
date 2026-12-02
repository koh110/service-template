import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// toolchain version の整合性検査 (service-template issue #45)。
// source of truth は root package.json の engines.node / packageManager の 1 箇所。
// Dockerfile / GitHub Actions / .node-version / @types.node / TypeScript major の
// mirror drift を検出する。検出時は exit 1 (warn フェーズでは CI 側の
// continue-on-error で merge を止めない)。

export type ToolchainFinding = { file: string; message: string }

function majorOf(spec: string): number | undefined {
  const m = spec.match(/(\d+)/)
  const value = m ? m[1] : undefined
  return value === undefined ? undefined : Number(value)
}

function collectNodeVersionValues(text: string): { raw: string; line: number }[] {
  const found: { raw: string; line: number }[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]?.match(/node-version:\s*(.+?)\s*$/)
    if (!m) {
      continue
    }
    let raw = m[1] ?? ''
    if (raw.startsWith('${{')) {
      // matrix 参照は matrix 定義側のリテラルで検査する
      continue
    }
    if (raw.startsWith('[') && raw.endsWith(']')) {
      for (const item of raw.slice(1, -1).split(',')) {
        const value = item.trim()
        if (value && !value.startsWith('${{')) {
          found.push({ raw: value, line: i + 1 })
        }
      }
      continue
    }
    found.push({ raw, line: i + 1 })
  }
  return found
}

type RootPackageJson = {
  engines?: { node?: string }
  packageManager?: string
}

type WorkspacePackageJson = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

function workspacePackageJsons(repoRoot: string): { file: string; pkg: WorkspacePackageJson }[] {
  const dir = join(repoRoot, 'packages')
  if (!existsSync(dir)) {
    return []
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => {
      return entry.isDirectory()
    })
    .map((entry) => {
      return join(dir, entry.name, 'package.json')
    })
    .filter((file) => {
      return existsSync(file)
    })
    .map((file) => {
      const pkg: WorkspacePackageJson = JSON.parse(readFileSync(file, 'utf8'))
      return { file, pkg }
    })
}

export function checkToolchain(repoRoot: string): {
  findings: ToolchainFinding[]
  exitCode: number
} {
  const findings: ToolchainFinding[] = []
  const rootPkgPath = join(repoRoot, 'package.json')
  const rootPkg: RootPackageJson = JSON.parse(readFileSync(rootPkgPath, 'utf8'))

  const enginesNode: string | undefined = rootPkg.engines?.node
  if (!enginesNode) {
    findings.push({
      file: 'package.json',
      message:
        'toolchain source of truth 未定義: root package.json の engines.node を定義してください'
    })
  }
  if (!rootPkg.packageManager) {
    findings.push({
      file: 'package.json',
      message: 'packageManager 未定義: npm version を明示してください (例 "npm@11.20.0")'
    })
  }

  const major = enginesNode ? majorOf(enginesNode) : undefined

  if (major !== undefined) {
    // .node-version は source of truth ではなく mirror。置くなら SOT と一致していなければならない
    const nodeVersionPath = join(repoRoot, '.node-version')
    if (existsSync(nodeVersionPath)) {
      const value = readFileSync(nodeVersionPath, 'utf8').trim()
      if (majorOf(value) !== major) {
        findings.push({
          file: '.node-version',
          message: `Node major drift: .node-version=${value} (expected ${major} from engines.node)`
        })
      }
    }

    // GitHub Actions setup-node
    const workflowsDir = join(repoRoot, '.github', 'workflows')
    if (existsSync(workflowsDir)) {
      for (const name of readdirSync(workflowsDir)) {
        if (!/\.(ya?ml)$/.test(name)) {
          continue
        }
        const file = `.github/workflows/${name}`
        const values = collectNodeVersionValues(readFileSync(join(workflowsDir, name), 'utf8'))
        for (const { raw, line } of values) {
          if (majorOf(raw) !== major) {
            findings.push({
              file: `${file}:${line}`,
              message: `Node major drift: setup-node node-version=${raw} (expected ${major} from engines.node)`
            })
          }
        }
      }
    }

    // Dockerfile base image
    for (const { file } of workspacePackageJsons(repoRoot)) {
      const dockerfilePath = file.replace(/package\.json$/, 'Dockerfile')
      if (!existsSync(dockerfilePath)) {
        continue
      }
      const relFile = dockerfilePath.slice(repoRoot.length + 1)
      const lines = readFileSync(dockerfilePath, 'utf8').split('\n')
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i]?.match(/^FROM\s+node:([^\s]+)/)
        if (!m) {
          continue
        }
        const base = m[1] ?? ''
        if (majorOf(base) !== major) {
          findings.push({
            file: `${relFile}:${i + 1}`,
            message: `Node major drift: FROM node:${base} (expected ${major} from engines.node)`
          })
        }
      }
    }

    // @types/node major と TypeScript major drift
    const typescriptMajors = new Map<number, string[]>()
    for (const { pkg, file } of workspacePackageJsons(repoRoot)) {
      const relFile = file.slice(repoRoot.length + 1)
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      const typesNode: string | undefined = deps['@types/node']
      if (typesNode && majorOf(typesNode) !== major) {
        findings.push({
          file: relFile,
          message: `@types/node major drift: ${typesNode} (runtime Node major is ${major})`
        })
      }
      const typescript: string | undefined = deps['typescript']
      if (typescript) {
        const tsMajor = majorOf(typescript)
        if (tsMajor !== undefined) {
          const list = typescriptMajors.get(tsMajor) ?? []
          list.push(relFile)
          typescriptMajors.set(tsMajor, list)
        }
      }
    }
    if (typescriptMajors.size > 1) {
      const entries = [...typescriptMajors.entries()].sort((a, b) => {
        return b[1].length - a[1].length
      })
      const majority = entries[0]
      const others = entries.slice(1)
      if (majority) {
        for (const [tsMajor, files] of others) {
          findings.push({
            file: files.join(', '),
            message: `TypeScript major drift: ${tsMajor} (majority is ${majority[0]}: ${majority[1].join(', ')})`
          })
        }
      }
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printFindings(result: { findings: ToolchainFinding[]; exitCode: number }): void {
  if (result.findings.length === 0) {
    console.log('toolchain consistency: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`warn ${finding.file}: ${finding.message}`)
  }
  console.log(`toolchain consistency: findings ${result.findings.length}`)
}
