/**
 * `truncateTables()` の呼び出しを `beforeAll` のコールバック内に限定するルール
 * (agents/testing-guidelines.md「並列実行への耐性」)。
 *
 * `beforeEach` や test 本文・ファイルトップレベルで呼ぶと、同一 worker 内で並行実行される
 * 他テストのデータまで消してしまう。`truncateTables` は `beforeAll` での初期化時のみ許可する。
 *
 * 対象はテストファイル(`*.test.ts(x)`)とテスト補助ファイル(`packages/<pkg>/test/` 配下)。
 * AST node の `parent` 循環参照を避けるため、`beforeAll` 検出時は部分木を下向き反復走査して
 * 許可対象をマークし、`truncateTables` 呼び出し自体は visitor の Visit 順(ancestor 先)で判定する。
 *
 * 既知の限界:
 * - `beforeAll` 内で定義した関数を後から呼び出す間接的な呼び出しは検出できない。
 * - 変数名を経由した呼び出し(`const t = truncateTables; t(...)`)は検出しない。
 */
import type { CallExpressionNode, Rule } from '../types.ts'

const TEST_FILE = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$/

const MESSAGE =
  'truncateTables() は beforeAll のコールバック内でのみ呼んでください(beforeEach / test 本文で呼ぶと同一 worker の他テストのデータまで消えます。agents/testing-guidelines.md 参照)'

function isNamedCall(node: unknown, name: string): node is CallExpressionNode {
  const candidate = node as CallExpressionNode
  return (
    candidate.type === 'CallExpression' &&
    candidate.callee.type === 'Identifier' &&
    candidate.callee.name === name
  )
}

/** AST node は `parent` 等の循環参照がありうるため、visited set と parent skip で反復走査する。
 * root は pop 時に処理するので visited の初期値に含めない(含めると root が skip される)。
 * oxlint の plugin AST は visitor ごとに新しい JS object を生成しうるので、ノード同一性ではなく
 * 位置(range)で照合する。 */
function rangeKey(node: unknown): string | null {
  const range = (node as { range?: unknown }).range
  if (
    Array.isArray(range) &&
    range.length === 2 &&
    typeof range[0] === 'number' &&
    typeof range[1] === 'number'
  ) {
    return `${range[0]}:${range[1]}`
  }
  return null
}

function markAllowedWithin(root: unknown, allowed: Set<string>): void {
  const visited = new Set<unknown>()
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (typeof current !== 'object' || current === null || visited.has(current)) {
      continue
    }
    visited.add(current)
    if (isNamedCall(current, 'truncateTables')) {
      const key = rangeKey(current)
      if (key !== null) {
        allowed.add(key)
      }
    }
    const record = current as Record<string, unknown>
    for (const [key, value] of Object.entries(record)) {
      if (key === 'parent') {
        continue
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          if (!visited.has(item)) {
            stack.push(item)
          }
        }
      } else if (!visited.has(value)) {
        stack.push(value)
      }
    }
  }
}

export const truncateTablesInBeforeAllRule: Rule = {
  meta: {
    docs: {
      description: 'truncateTables() の呼び出しを beforeAll コールバック内に限定する'
    }
  },
  create(context) {
    if (!TEST_FILE.test(context.filename)) {
      return {}
    }
    const allowed = new Set<string>()
    return {
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'beforeAll') {
          markAllowedWithin(node, allowed)
          return
        }
        if (isNamedCall(node, 'truncateTables')) {
          const key = rangeKey(node)
          if (key === null || !allowed.has(key)) {
            context.report({ node, message: MESSAGE })
          }
        }
      }
    }
  }
}
