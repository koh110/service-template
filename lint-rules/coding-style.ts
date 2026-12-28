/**
 * パッケージ横断のコーディング規約(agents/lint-rules.md)を機械的に強制するための
 * oxlint JS plugin。ルート vite.config.ts の `lint.jsPlugins` から読み込まれる。
 * api handler 固有の契約は `index.ts`(プラグイン名 `api-contract`)側に置く。
 */
import type { Plugin } from './types.ts'
import { enforceZodEntrypointRule } from './rules/enforce-zod-entrypoint.ts'
import { noProcessEnvOutsideConfigRule } from './rules/no-process-env-outside-config.ts'
import { enforceLoggerLiteralRule } from './rules/enforce-logger-literal.ts'
import { noAmbiguousFirstRule } from './rules/no-ambiguous-first.ts'
import { noWriteInLoopRule } from './rules/no-write-in-loop.ts'
import { requireWhereOnWriteRule } from './rules/require-where-on-write.ts'
import { requireReturnResponseRule } from './rules/require-return-response.ts'
import { noArrowComponentRule } from './rules/no-arrow-component.ts'
import { noVitestImportRule } from './rules/no-vitest-import.ts'
import { truncateTablesInBeforeAllRule } from './rules/truncate-tables-in-before-all.ts'
import { noMockInGlobalSetupRule } from './rules/no-mock-in-global-setup.ts'
import { noApiCallInUseEffectRule } from './rules/no-api-call-in-use-effect.ts'
import { noMemoizationHooksRule } from './rules/no-memoization-hooks.ts'
import { noServerActionFormsRule } from './rules/no-server-action-forms.ts'
import { noTsNodeLoaderRule } from './rules/no-ts-node-loader.ts'
import { noRhfManualSyncRule } from './rules/no-rhf-manual-sync.ts'
import { noFormStateDuplicationRule } from './rules/no-form-state-duplication.ts'
import { noManualFormResetRule } from './rules/no-manual-form-reset.ts'

const plugin: Plugin = {
  meta: {
    name: 'coding-style'
  },
  rules: {
    'no-process-env-outside-config': noProcessEnvOutsideConfigRule,
    'enforce-zod-entrypoint': enforceZodEntrypointRule,
    'enforce-logger-literal': enforceLoggerLiteralRule,
    'no-ambiguous-first': noAmbiguousFirstRule,
    'no-write-in-loop': noWriteInLoopRule,
    'require-where-on-write': requireWhereOnWriteRule,
    'require-return-response': requireReturnResponseRule,
    'no-arrow-component': noArrowComponentRule,
    'no-vitest-import': noVitestImportRule,
    'truncate-tables-in-before-all': truncateTablesInBeforeAllRule,
    'no-mock-in-global-setup': noMockInGlobalSetupRule,
    'no-memoization-hooks': noMemoizationHooksRule,
    'no-api-call-in-use-effect': noApiCallInUseEffectRule,
    'no-server-action-forms': noServerActionFormsRule,
    'no-ts-node-loader': noTsNodeLoaderRule,
    'no-rhf-manual-sync': noRhfManualSyncRule,
    'no-form-state-duplication': noFormStateDuplicationRule,
    'no-manual-form-reset': noManualFormResetRule
  }
}

export default plugin
