import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

// client の API 通信・Server Action 境界の静的検査 (service-template issue #40)。
// AGENTS.md の通信規約を warn フェーズの checker として機械化する。
//
// 対象は packages/client/src の .ts / .tsx。以下のものを除外する:
//   - `_lib/api.ts` / `_lib/api.client.ts`: 通信の共通実装そのもの
//   - `proxy/api/**`: backend への forward を担う route handler
//   - `*.test.*`: fixture / mock の fetch は検査対象外
//   - `'use server'` ファイル: Server Action は server 側 client を直接使える
//
// 検査内容:
//   1. `'use client'` ファイルが server-only な module(`_lib/api`、`.server`、
//      `server-only`)を import しないこと。
//   2. 直書きの `fetch('/api/...')` をしないこと。backend 通信は
//      `/proxy/api/` 経由にし、同一オリジンの Next.js 自身の route
//      (`/api/auth/**`)は backend ではないため許可する。
//   3. API error response の `.detail` を直接参照しないこと
//      (単一入口は `extractErrorMessage`)。
//   4. `useActionState` を使わないこと(GET は Server Action、mutation は
//      client-side function の規約)。
// 検出時は exit 1(warn フェーズでは CI 側の echo ガードで merge を止めない)。
export type ClientBoundaryFinding = {
  file: string
  message: string
}

export type ClientBoundaryResult = {
  findings: ClientBoundaryFinding[]
  exitCode: number
}

const CLIENT_SRC = join('packages', 'client', 'src')
function sourceFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) {
    return found
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      sourceFiles(abs, found)
    } else if (
      entry.isFile() &&
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name)
    ) {
      found.push(abs)
    }
  }
  return found
}

function isExcluded(relToClientSrc: string): boolean {
  return (
    relToClientSrc.endsWith(join('_lib', 'api.ts')) ||
    relToClientSrc.endsWith(join('_lib', 'api.client.ts')) ||
    relToClientSrc.startsWith(join('proxy', 'api') + '/')
  )
}

function isClientFile(content: string): boolean {
  return /^\s*(['"])use client\1/.test(content)
}

function isServerFile(content: string): boolean {
  return /^\s*(['"])use server\1/.test(content)
}

function importSpecifiers(content: string): string[] {
  const specifiers: string[] = []
  const re =
    /(?:^|\n)\s*(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g
  for (const match of content.matchAll(re)) {
    const specifier = match[1] ?? match[2]
    if (specifier !== undefined) {
      specifiers.push(specifier)
    }
  }
  return specifiers
}

// server-only な module への import か。`api.client` は client 側ラッパーなので許可する。
function isServerOnlySpecifier(specifier: string): boolean {
  if (specifier === 'server-only') {
    return true
  }
  const baseName = specifier.split('/').pop() ?? specifier
  if (baseName === 'api' || baseName.endsWith('.server')) {
    return true
  }
  return specifier.endsWith('/api')
}

// 直書き fetch の URL が backend API への直接呼び出しか。
function isDirectBackendFetch(content: string): boolean {
  const re = /\bfetch\(\s*['"`]([^'"`]+)['"`]/g
  for (const match of content.matchAll(re)) {
    const url = match[1] ?? ''
    if (
      url.startsWith('/api/') &&
      !url.startsWith('/proxy/api/') &&
      !url.startsWith('/api/auth/')
    ) {
      return true
    }
  }
  return false
}

export function checkClientBoundary(repoRoot: string): ClientBoundaryResult {
  const findings: ClientBoundaryFinding[] = []
  const clientSrc = join(repoRoot, CLIENT_SRC)
  if (!existsSync(clientSrc)) {
    return { findings, exitCode: 0 }
  }

  for (const abs of sourceFiles(clientSrc)) {
    const rel = relative(clientSrc, abs)
    if (isExcluded(rel)) {
      continue
    }
    const content = readFileSync(abs, 'utf8')
    const file = relative(repoRoot, abs)
    const push = (message: string) => {
      findings.push({ file, message })
    }

    if (isServerFile(content)) {
      continue
    }

    if (isClientFile(content)) {
      for (const specifier of importSpecifiers(content)) {
        if (isServerOnlySpecifier(specifier)) {
          push(`client component から server-only な module '${specifier}' を import しない`)
        }
      }
    }

    if (isDirectBackendFetch(content)) {
      push("直書きの fetch('/api/...') をしない。backend 通信は /proxy/api/ 経由にする")
    }

    if (/\b\.detail\b/.test(content)) {
      push('API error response の `.detail` を直接参照しない。`extractErrorMessage` を使う')
    }

    if (/\buseActionState\b/.test(content)) {
      push(
        '`useActionState` を使わない。GET は Server Action、mutation は client-side function を使う'
      )
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 }
}

export function printClientBoundaryFindings(result: ClientBoundaryResult): void {
  if (result.findings.length === 0) {
    console.log('client boundary: findings 0')
    return
  }
  for (const finding of result.findings) {
    console.log(`client boundary: ${finding.file}: ${finding.message}`)
  }
  console.log(`client boundary: findings ${result.findings.length}`)
}
