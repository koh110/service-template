/**
 * `useMemo` / `useCallback` の使用を抑制する warn ルール(AGENTS.md の React Guidelines
 * 「useCallback, useMemoの利用を避ける(パフォーマンスに問題が発生した場合のみ利用を検討)」、
 * issue #33 の対象候補)。
 *
 * 意味解析が不要な hook 呼び出しそのものの検出にとどめ、例外(実測済みのパフォーマンス問題)は
 * 理由付き disable コメントで許可する(warn なので CI は止めない。例外の追跡性は
 * suppression audit `check-suppression-audit`(issue #47)で担保する)。
 *
 * 既知の限界: `useMemo` を呼ばずに参照だけしているケース(未使用 import)は検出しない。
 */
import type { Rule } from '../types.ts'

const REACT_PACKAGES = ['/packages/client/', '/packages/spa/']
const MEMO_HOOKS = new Set(['useMemo', 'useCallback'])

const MESSAGE =
  'useMemo / useCallback は原則使わない。パフォーマンス問題を実測した場合だけ使い、disable コメントに理由を書く(agents/lint-rules.md 参照)'

export const noMemoizationHooksRule: Rule = {
  meta: {
    docs: {
      description: 'useMemo / useCallback の使用を避ける(warn。例外は理由付き disable で許可)'
    }
  },
  create(context) {
    if (
      !REACT_PACKAGES.some((pkg) => {
        return context.filename.includes(pkg)
      })
    ) {
      return {}
    }
    return {
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && MEMO_HOOKS.has(node.callee.name)) {
          context.report({
            node,
            message: MESSAGE
          })
        }
      }
    }
  }
}
