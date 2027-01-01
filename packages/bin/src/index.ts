#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { developmentEnv } from './lib/development-env.ts'
import { initLocal } from './lib/init-local.ts'

const { positionals, tokens } = parseArgs({
  strict: false,
  allowPositionals: true,
  options: {},
  tokens: true
})

// `docker-compose` サブコマンドに渡す引数を、parseArgs が消費したトークン列から
// 生の表記(rawName)のまま復元する。values だけを使うと `-d` と `--d` の区別や
// 引数の順序が失われ、docker compose にそのまま渡せる形に戻せないため。
function argsFrom(fromIndex: number) {
  const args: string[] = []
  for (const token of tokens) {
    if (token.index < fromIndex) {
      continue
    }
    if (token.kind === 'positional') {
      args.push(token.value)
    } else if (token.kind === 'option') {
      args.push(token.inlineValue ? `${token.rawName}=${token.value}` : token.rawName)
    } else if (token.kind === 'option-terminator') {
      args.push('--')
    }
  }
  return args
}

async function main() {
  if (positionals[0] === 'init-local') {
    return await initLocal()
  }
  if (positionals[0] === 'env') {
    const [, packageName] = positionals
    return await developmentEnv(packageName)
  }
  if (positionals[0] === 'check-toolchain') {
    const { checkToolchain, printFindings } = await import('./lib/check-toolchain.ts')
    const result = checkToolchain(process.cwd())
    printFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-workspace-quality') {
    const { checkWorkspaceQuality, printWorkspaceQualityFindings } =
      await import('./lib/check-workspace-quality.ts')
    const result = checkWorkspaceQuality(process.cwd())
    printWorkspaceQualityFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-local-only') {
    const { checkLocalOnly, printLocalOnlyFindings } = await import('./lib/check-local-only.ts')
    const result = checkLocalOnly(process.cwd())
    printLocalOnlyFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-verify-wiring') {
    const { checkVerifyWiring, printVerifyWiringFindings } =
      await import('./lib/check-verify-wiring.ts')
    const result = checkVerifyWiring(process.cwd())
    printVerifyWiringFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'docker-compose') {
    const rawArgs = argsFrom(1)
    const { runDockerCompose } = await import('./lib/docker-compose.ts')
    process.exitCode = await runDockerCompose(rawArgs)
    return
  }
  if (positionals[0] === 'check-ci-triggers') {
    const { checkCiTriggers, printCiTriggerFindings } = await import('./lib/check-ci-triggers.ts')
    const result = checkCiTriggers(process.cwd())
    printCiTriggerFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-suppressions') {
    const { checkSuppressions, printSuppressionFindings } =
      await import('./lib/check-suppressions.ts')
    const result = checkSuppressions(process.cwd())
    printSuppressionFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-task-structure') {
    const { checkTaskStructure, printTaskStructureFindings } =
      await import('./lib/check-task-structure.ts')
    const result = checkTaskStructure(process.cwd())
    printTaskStructureFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-docker-invariants') {
    const { checkDockerInvariants, printDockerInvariantFindings } =
      await import('./lib/check-docker-invariants.ts')
    const result = checkDockerInvariants(process.cwd())
    printDockerInvariantFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-package-boundaries') {
    const { checkPackageBoundaries, printPackageBoundaryFindings } =
      await import('./lib/check-package-boundaries.ts')
    const result = checkPackageBoundaries(process.cwd())
    printPackageBoundaryFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-migration-seed-inserts') {
    const { checkMigrationSeedInserts, printMigrationSeedFindings } =
      await import('./lib/check-migration-seed-inserts.ts')
    const result = checkMigrationSeedInserts(process.cwd())
    printMigrationSeedFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-destructive-migrations') {
    const { checkDestructiveMigrations, printDestructiveMigrationFindings } =
      await import('./lib/check-destructive-migrations.ts')
    const result = checkDestructiveMigrations(process.cwd())
    printDestructiveMigrationFindings(result)
    process.exitCode = result.exitCode
    return
  }
  if (positionals[0] === 'check-seed-structure') {
    const { checkSeedStructure, printSeedStructureFindings } =
      await import('./lib/check-seed-structure.ts')
    const result = checkSeedStructure(process.cwd())
    printSeedStructureFindings(result)
    process.exitCode = result.exitCode
    return
  }
}
main().catch(console.error)
