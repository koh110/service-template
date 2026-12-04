/**
 * グローバルテスト setup ファイル(`packages/<pkg>/test/setup.ts` / `test/globalSetup.ts`)での
 * `vi.mock()` / `vi.doMock()` 定義を禁止するルール(agents/testing-guidelines.md「並列実行への耐性」)。
 *
 * 全テストに効くモックは依存関係を見えなくし、特定のテストで実物が必要になったときに外せない。
 * 共有したいモックはモック本体ではなく mock factory 関数を export し、各テストファイル側で
 * 個別に `vi.mock` を呼ぶ運用にする。
 *
 * `*.test.ts` 内の `vi.mock` は規約どおりの書き方なので対象外(ファイル名で判定)。
 *
 * 既知の限界: `const m = vi.mock; m(...)` 変数経由の呼び出しは検出しない。
 */
import type { Rule } from '../types.ts'

const GLOBAL_SETUP_FILE = /(^|\/)test\/[^/]*[Ss]etup\.[cm]?[jt]sx?$/

const MOCK_METHODS = new Set(['mock', 'doMock'])

const MESSAGE =
  'グローバル setup ファイル(test/setup.ts / test/globalSetup.ts)で vi.mock を定義しないでください。共有モックは mock factory を export し各テストファイル側で個別に vi.mock を呼んでください(agents/testing-guidelines.md 参照)'

export const noMockInGlobalSetupRule: Rule = {
  meta: {
    docs: {
      description: 'グローバルテスト setup での vi.mock 定義を禁止する'
    }
  },
  create(context) {
    if (!GLOBAL_SETUP_FILE.test(context.filename)) {
      return {}
    }
    return {
      CallExpression(node) {
        const callee = node.callee
        if (
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'vi' &&
          callee.property.type === 'Identifier' &&
          MOCK_METHODS.has(callee.property.name)
        ) {
          context.report({ node, message: MESSAGE })
        }
      }
    }
  }
}
