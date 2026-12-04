/**
 * テストコードでの `vitest` パッケージ直接 import を禁止するルール
 * (agents/testing-guidelines.md「import 元」)。
 *
 * テストは `vite-plus/test`(型は `vite-plus/test/node`)から import する。vite-plus(vp)は
 * テストランナーとして vitest 互換の実装を内部に持つが `vitest` パッケージ自体には依存しない
 * ため、直接 import するとランナーのバージョン二重管理になる。
 *
 * 対象はテストファイル(`*.test.ts(x)`)とテスト補助ファイル(`packages/<pkg>/test/` 配下)。
 * static import・`import type`・dynamic import・`require('vitest')` を静的に検出する。
 *
 * 既知の限界: `export { x } from 'vitest'` 形式の re-export は検出しない。
 */
import type { ImportDeclarationNode, Rule } from '../types.ts'

const TEST_FILE = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$/

const MESSAGE =
  "テストコードは 'vitest' から直接 import せず 'vite-plus/test'(型は 'vite-plus/test/node')を利用してください(agents/testing-guidelines.md 参照)"

function isVitestSource(value: unknown): value is string {
  return typeof value === 'string' && (value === 'vitest' || value.startsWith('vitest/'))
}

export const noVitestImportRule: Rule = {
  meta: {
    docs: {
      description: 'テストコードでの vitest パッケージ直接 import を禁止する'
    }
  },
  create(context) {
    if (!TEST_FILE.test(context.filename)) {
      return {}
    }
    return {
      ImportDeclaration(node: ImportDeclarationNode) {
        if (isVitestSource(node.source.value)) {
          context.report({ node, message: MESSAGE })
        }
      },
      ImportExpression(node) {
        // dynamic import: oxlint は CallExpression ではなく ImportExpression として visitor に渡す
        const source = node.source
        if (
          source !== null &&
          source !== undefined &&
          source.type === 'Literal' &&
          isVitestSource(source.value)
        ) {
          context.report({ node, message: MESSAGE })
        }
      },
      CallExpression(node) {
        const firstArg = node.arguments[0]
        if (firstArg === undefined || firstArg.type !== 'Literal') {
          return
        }
        const viaRequire = node.callee.type === 'Identifier' && node.callee.name === 'require'
        if (viaRequire && isVitestSource(firstArg.value)) {
          context.report({ node, message: MESSAGE })
        }
      }
    }
  }
}
