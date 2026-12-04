/**
 * useEffect 内の API 呼び出しを禁止するルール(AGENTS.md の React Guidelines
 * 「useEffectでAPI Callすることを禁じる(GET は Server Actions、変更系はイベントハンドラから呼ぶ)」、
 * issue #33 の対象候補)。
 *
 * 検出対象は `useEffect` の第1引数 callback の範囲内で、既知の API 入口
 * (`fetch` / `client` / `fetcher`(packages/client/src/app/_lib/api.ts 等の export)
 * もしくは `api.*` の member call)が直接呼ばれるパターン。
 * useEffect callback の範囲判定は AST node の object identity ではなく range 比較で行う
 * (visitor をまたいだ identity は当てにならないため。#113 の教訓)。
 *
 * 既知の限界:
 * - API 入口名之外的な wrapper(独自 helper 経由)は検出しない。helper 追加時に名前一覧を更新する。
 * - useEffect 自体の禁止(変更検知用途)は意味解析が必要なため本ルールでは扱わない(AGENTS.md 側で guidline のまま)。
 */
import type { Rule } from '../types.ts'

const REACT_PACKAGES = ['/packages/client/', '/packages/spa/']
const API_ENTRY_NAMES = new Set(['fetch', 'client', 'fetcher'])

const MESSAGE =
  'useEffect 内で API を呼ばない。GET は Server Actions、変更系はイベントハンドラから呼ぶ(agents/lint-rules.md 参照)'

export const noApiCallInUseEffectRule: Rule = {
  meta: {
    docs: {
      description:
        'useEffect callback 内の API 呼び出し(fetch / client / fetcher / api.*)を禁止する'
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
    const effectRanges: [number, number][] = []
    return {
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'useEffect') {
          const callback = node.arguments[0]
          if (
            callback !== undefined &&
            (callback.type === 'ArrowFunctionExpression' || callback.type === 'FunctionExpression')
          ) {
            effectRanges.push([callback.range[0], callback.range[1]])
          }
          return
        }

        const isApiEntry =
          (node.callee.type === 'Identifier' && API_ENTRY_NAMES.has(node.callee.name)) ||
          (node.callee.type === 'MemberExpression' &&
            node.callee.object.type === 'Identifier' &&
            node.callee.object.name === 'api')
        if (!isApiEntry) {
          return
        }

        const calleeStart = node.callee.type === 'Identifier' ? node.callee.range[0] : node.range[0]
        if (
          effectRanges.some(([start, end]) => {
            return calleeStart >= start && calleeStart <= end
          })
        ) {
          context.report({
            node,
            message: MESSAGE
          })
        }
      }
    }
  }
}
