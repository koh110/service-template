/**
 * `where` を伴わない update / delete を禁止するルール(agents/drizzle-guidelines.md)。
 *
 * drizzle の `update(table).set(...)` と `delete(table)` は、`where` を付け忘れても型エラーに
 * ならず、table の全行を書き換える。全行が対象であることが要件の場合は `` where(sql`true`) `` と
 * 書いて意図を示す。
 *
 * `Map` の `delete` や route 登録の `app.delete(...)` と区別するため、`shared/src/tables` から
 * import した table を引数に渡している呼び出しだけを対象にする。
 *
 * 既知の限界:
 * - table を関数の引数や変数で受け取る呼び出しは検出しない。
 * - 途中まで組み立てた query を変数に代入し、後から `where` を付ける書き方は違反として扱う。
 */
import type { CallExpressionNode, Rule } from '../types.ts'

const MESSAGE =
  'where の無い update / delete は table の全行を書き換えます。where で対象を絞り込んでください。全行が対象であることが要件なら where(sql`true`) と書いて意図を示してください(agents/drizzle-guidelines.md 参照)'

const TABLES_MODULE = 'shared/src/tables'
const TARGET_METHODS = new Set(['update', 'delete'])

function calledMethodName(node: CallExpressionNode): string | null {
  const { callee } = node
  if (
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.property.type !== 'Identifier'
  ) {
    return null
  }
  return callee.property.name
}

/** 同じ method chain の、node より後ろに `where(...)` が続くか */
function isFollowedByWhere(node: CallExpressionNode): boolean {
  let current = node
  while (current.parent.type === 'MemberExpression' && current.parent.object === current) {
    const call = current.parent.parent
    if (call.type !== 'CallExpression' || call.callee !== current.parent) {
      return false
    }
    if (calledMethodName(call) === 'where') {
      return true
    }
    current = call
  }
  return false
}

export const requireWhereOnWriteRule: Rule = {
  meta: {
    docs: {
      description: 'where を伴わない drizzle の update / delete を禁止する'
    }
  },
  create(context) {
    // `import * as tables` と `import { user }` のどちらの書き方でも table と判定する
    const namespaces = new Set<string>()
    const tables = new Set<string>()

    function isTable(argument: CallExpressionNode['arguments'][number] | undefined): boolean {
      if (argument?.type === 'Identifier') {
        return tables.has(argument.name)
      }
      return (
        argument?.type === 'MemberExpression' &&
        argument.object.type === 'Identifier' &&
        namespaces.has(argument.object.name)
      )
    }

    return {
      ImportDeclaration(node) {
        if (node.source.value !== TABLES_MODULE) {
          return
        }
        for (const specifier of node.specifiers) {
          const names = specifier.type === 'ImportNamespaceSpecifier' ? namespaces : tables
          names.add(specifier.local.name)
        }
      },
      CallExpression(node) {
        const name = calledMethodName(node)
        if (name === null || !TARGET_METHODS.has(name) || !isTable(node.arguments[0])) {
          return
        }
        if (isFollowedByWhere(node)) {
          return
        }

        context.report({
          node,
          message: MESSAGE
        })
      }
    }
  }
}
