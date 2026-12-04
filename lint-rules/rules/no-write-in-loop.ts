/**
 * ループ内部での DB write を繰り返すことを禁じるルール(AGENTS.md「ループ処理の内部で
 * INSERT/UPDATE/DELETE を繰り返し実行することを禁じる」、agents/prisma-guidelines.md)。
 *
 * ループ(for / for-of / for-in / while / do-while)と配列反復メソッド
 * (forEach / map / filter / reduce / reduceRight / some / every / flatMap / find /
 * findIndex)の callback 内側で、Prisma Client の write 操作
 * (create / update / upsert / delete とその Many 系、$executeRaw / $executeRawUnsafe)
 * を検出する。反復 1 回につき 1 回の DB round-trip が発生するため、
 * createMany / updateMany 等のバッチへ寄せるかループ外で実行する(AGENTS.md 参照)。
 *
 * 検出対象は write のみ(AGENTS.md の禁止対象は INSERT/UPDATE/DELETE であり、
 * ループ内の SELECT はこのルールでは扱わない)。
 *
 * 既知の限界:
 * - `client['create'](...)` のような computed property 経由の呼び出しは検出しない。
 * - 再帰や、ループ外で定義した関数をループ内から呼ぶ間接的な write は検出しない
 *   (callback が変数経由で渡されている場合も function literal として見えない)。
 * - `$transaction` 自体はバッチ用途と混在するため検出対象にしない。
 */
import type { CallExpressionNode, Rule } from '../types.ts'

const MESSAGE =
  'ループ内部で DB write(create / update / upsert / delete と Many 系、$executeRaw)を繰り返すことは禁じられています。バッチ(createMany 等)へ寄せるかループ外で実行してください(AGENTS.md・agents/prisma-guidelines.md 参照)'

const WRITE_METHODS = new Set([
  'create',
  'createMany',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  '$executeRaw',
  '$executeRawUnsafe'
])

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
  const callee = (node as unknown as CallExpressionNode).callee
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    WRITE_METHODS.has(callee.property.name)
  )
}

/** tagged template 形式の `$executeRaw`...` を write として検出する。 */
function isWriteTaggedTemplate(node: AnyNode): boolean {
  const tag = (node as { tag?: AnyNode }).tag
  if (tag === undefined || tag.type !== 'MemberExpression') {
    return false
  }
  const member = tag as { computed?: boolean; property?: AnyNode & { name?: string } }
  return (
    !member.computed &&
    member.property?.type === 'Identifier' &&
    member.property.name !== undefined &&
    WRITE_METHODS.has(member.property.name)
  )
}

function isWriteNode(node: AnyNode): boolean {
  if (node.type === 'CallExpression') {
    return isWriteCall(node)
  }
  if (node.type === 'TaggedTemplateExpression') {
    return isWriteTaggedTemplate(node)
  }
  return false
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
    if (isNode(current) && isWriteNode(current)) {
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
      description: 'ループ・配列反復 callback の内部で Prisma の write を繰り返すことを禁止する'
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
          if (isWriteNode(node)) {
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
      },
      TaggedTemplateExpression(node) {
        if (loopDepth > 0 && isWriteTaggedTemplate(node)) {
          report(node)
        }
      }
    }
  }
}
