/**
 * ループ内部での DB write を繰り返すことを禁じるルール(AGENTS.md「ループ処理の内部で
 * INSERT/UPDATE/DELETE を繰り返し実行することを禁じる」、agents/drizzle-guidelines.md)。
 *
 * ループ(for / for-of / for-in / while / do-while)と配列反復メソッド
 * (forEach / map / filter / reduce / reduceRight / some / every / flatMap / find /
 * findIndex)の callback 内側で、drizzle の write 操作(insert / update / delete /
 * refreshMaterializedView / execute)を検出する。反復 1 回につき 1 回の DB round-trip が
 * 発生するため、values() へ配列を渡す等で 1 回にまとめるかループ外で実行する(AGENTS.md 参照)。
 *
 * 検出対象は write のみ(AGENTS.md の禁止対象は INSERT/UPDATE/DELETE であり、
 * ループ内の SELECT はこのルールでは扱わない)。ただし execute は渡された SQL が read か
 * write かを構文から判定しきれないため、常に write として扱う。
 *
 * 既知の限界:
 * - `client['insert'](...)` のような computed property 経由の呼び出しは検出しない。
 * - 再帰や、ループ外で定義した関数をループ内から呼ぶ間接的な write は検出しない
 *   (callback が変数経由で渡されている場合も function literal として見えない)。
 * - `transaction` 自体はバッチ用途と混在するため検出対象にしない。
 * - `$client.query(...)` のように drizzle を通さずに実行する SQL は検出しない。
 */
import type { CallExpressionNode, Rule } from '../types.ts'

const MESSAGE =
  'ループ内部で DB write(insert / update / delete / execute)を繰り返すことは禁じられています。values() に配列を渡す、inArray で対象をまとめるなどで 1 回にするか、ループ外で実行してください(AGENTS.md・agents/drizzle-guidelines.md 参照)'

const WRITE_METHODS = new Set(['insert', 'update', 'delete', 'refreshMaterializedView', 'execute'])

const ITERATION_METHODS = new Set([
  'forEach',
  'map',
  'filter',
  'reduce',
  'reduceRight',
  'some',
  'every',
  'flatMap',
  'find',
  'findIndex'
])

type AnyNode = { type?: unknown }

function isWriteCall(node: AnyNode): boolean {
  if (node.type !== 'CallExpression') {
    return false
  }
  const callee = (node as unknown as CallExpressionNode).callee
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    WRITE_METHODS.has(callee.property.name)
  )
}

function isNode(value: unknown): value is AnyNode {
  return typeof value === 'object' && value !== null && typeof (value as AnyNode).type === 'string'
}

/** function literal の部分木を走査し、内側の write を報告する(callback scan)。
 * AST node には `parent` 等の循環参照がありうるため、visited set と parent skip で反復走査する。 */
function scanWithin(root: unknown, reportNode: (node: AnyNode) => void): void {
  const visited = new Set<unknown>()
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (typeof current !== 'object' || current === null || visited.has(current)) {
      continue
    }
    visited.add(current)
    if (isNode(current) && isWriteCall(current)) {
      reportNode(current)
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

export const noWriteInLoopRule: Rule = {
  meta: {
    docs: {
      description: 'ループ・配列反復 callback の内部で drizzle の write を繰り返すことを禁止する'
    }
  },
  create(context) {
    let loopDepth = 0
    const report = (node: AnyNode) => {
      context.report({ node: node as CallExpressionNode, message: MESSAGE })
    }
    const enterLoop = () => {
      loopDepth++
    }
    const exitLoop = () => {
      loopDepth--
    }

    return {
      ForStatement: enterLoop,
      'ForStatement:exit': exitLoop,
      ForOfStatement: enterLoop,
      'ForOfStatement:exit': exitLoop,
      ForInStatement: enterLoop,
      'ForInStatement:exit': exitLoop,
      WhileStatement: enterLoop,
      'WhileStatement:exit': exitLoop,
      DoWhileStatement: enterLoop,
      'DoWhileStatement:exit': exitLoop,
      CallExpression(node) {
        if (loopDepth > 0) {
          // ループ本体(ループ内に書かれた callback の body も含む)は語義的にループ内。
          if (isWriteCall(node)) {
            report(node)
          }
          return
        }
        // ループ外の配列反復メソッド: function literal として渡された callback 内を走査する。
        const callee = node.callee
        if (
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property.type === 'Identifier' &&
          ITERATION_METHODS.has(callee.property.name)
        ) {
          for (const arg of node.arguments) {
            if (arg.type === 'FunctionExpression' || arg.type === 'ArrowFunctionExpression') {
              scanWithin(arg, report)
            }
          }
        }
      }
    }
  }
}
