/**
 * 複数行に一致しても気付けない 1 件取得を禁止するルール(agents/drizzle-guidelines.md)。
 *
 * `limit(1)` と relational query の `findFirst` は、条件に一致した行のうち DB が最初に返した
 * 1 件を黙って返すため、一意であるべき条件に一意制約が無いことに気付けない。一意な値で
 * 1 件を特定する場合は、主キーか一意制約のある列で絞り込む(limit は要らない)。
 * 並び順で 1 件を選ぶこと自体が要件の場合(例: 最新の 1 件)は、`orderBy` を書けば対象外になる。
 *
 * 既知の限界:
 * - `const [row] = await db.select()...` のように、limit を付けずに先頭だけを取り出す書き方は
 *   検出しない(絞り込んだ列が一意かどうかを構文から判定できない)。
 * - 途中まで組み立てた query を変数に代入してから呼ぶ `limit(1)` は検出しない。`limit` という
 *   名前だけでは DB の query と判定できないため、同じ method chain に `from` がある場合に限る。
 * - `findFirst` の引数が変数渡しの場合は `orderBy` の有無を判定できないため違反として扱う。
 * - `query['limit'](1)` のような computed property 経由の呼び出しは検出しない。
 */
import type { CallExpressionNode, Rule } from '../types.ts'

const MESSAGE =
  '一意なレコードの取得では limit(1) や findFirst を使わず、主キーか一意制約のある列で絞り込んでください。並び順で 1 件を選ぶことが要件なら orderBy を指定してください(agents/drizzle-guidelines.md 参照)'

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

/** 同じ method chain の、node より後ろに続く呼び出し。`limit(1).orderBy(...)` の順でも書けるため */
function outermostCall(node: CallExpressionNode): CallExpressionNode {
  let current = node
  while (current.parent.type === 'MemberExpression' && current.parent.object === current) {
    const call = current.parent.parent
    if (call.type !== 'CallExpression' || call.callee !== current.parent) {
      break
    }
    current = call
  }
  return current
}

/** node を含む method chain で呼ばれている method 名を集める。引数の中は見ない。 */
function chainedMethodNames(node: CallExpressionNode): Set<string> {
  const names = new Set<string>()
  let current: CallExpressionNode['callee'] = outermostCall(node)
  while (current.type === 'MemberExpression' || current.type === 'CallExpression') {
    if (current.type === 'MemberExpression') {
      current = current.object
      continue
    }
    const name = calledMethodName(current)
    if (name !== null) {
      names.add(name)
    }
    current = current.callee
  }
  return names
}

function isAmbiguousLimit(node: CallExpressionNode): boolean {
  const [count] = node.arguments
  if (count === undefined || count.type !== 'Literal' || count.value !== 1) {
    return false
  }
  const names = chainedMethodNames(node)
  return names.has('from') && !names.has('orderBy')
}

function isAmbiguousFindFirst(node: CallExpressionNode): boolean {
  const [args] = node.arguments
  if (args === undefined || args.type !== 'ObjectExpression') {
    return true
  }
  return !args.properties.some((property) => {
    return (
      property.type === 'Property' &&
      !property.computed &&
      property.key.type === 'Identifier' &&
      property.key.name === 'orderBy'
    )
  })
}

export const noAmbiguousFirstRule: Rule = {
  meta: {
    docs: {
      description: 'orderBy を伴わずに 1 件を選ぶ limit(1) / findFirst を禁止する'
    }
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = calledMethodName(node)
        const isViolation =
          (name === 'limit' && isAmbiguousLimit(node)) ||
          (name === 'findFirst' && isAmbiguousFindFirst(node))
        if (!isViolation) {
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
