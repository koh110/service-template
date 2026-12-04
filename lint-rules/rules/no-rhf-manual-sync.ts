/**
 * React Hook Form の手動 field 同期(`watch` + `setValue` による同じ field 名への
 * 読込・書込)を検出するルール(agents/react-form.md「register を直接バインドし、
 * watch + setValue による手動ハンドリングを禁じる」、issue #33 追加 AC
 * 「watch + setValue の単純な手動同期パターンを検出できる」)。
 *
 * 検出対象は react-hook-form を import した file 内で、`watch('<literal>')` と
 * `setValue('<同じ literal>', ...)` の両方が出現するパターン。出現順に関係なく
 * 後方に出現した呼び出しを 1 件報告する。
 *
 * 既知の限界:
 * - 変数経由の field 名(`watch(fieldName)`)は literal 一致できないため対象外。
 * - 引数なし `watch()`(全 form 購読)は表示目的の正当使用と区別できないため検出しない。
 * - 異なる field 同士の watch/setValue は手動同期とみなさない。
 */
import type { CallExpressionNode, ImportDeclarationNode, Rule } from '../types.ts'

const MESSAGE =
  'watch + setValue で同じ field を手動同期しない。register を直接 bind する(agents/react-form.md 参照)'

export const noRhfManualSyncRule: Rule = {
  meta: {
    docs: {
      description:
        'react-hook-form を import した file で watch と setValue の同じ field 名 literal 併用を禁止する'
    }
  },
  create(context) {
    if (!context.filename.includes('/packages/client/')) {
      return {}
    }
    let hasRhfImport = false
    const watchedFields = new Set<string>()
    const setFields = new Set<string>()

    const literalField = (node: CallExpressionNode) => {
      const first = node.arguments[0]
      if (first === undefined || first.type !== 'Literal' || typeof first.value !== 'string') {
        return undefined
      }
      return first.value
    }

    return {
      ImportDeclaration(node: ImportDeclarationNode) {
        if (node.source.value === 'react-hook-form') {
          hasRhfImport = true
        }
      },
      CallExpression(node: CallExpressionNode) {
        if (!hasRhfImport || node.callee.type !== 'Identifier') {
          return
        }
        if (node.callee.name === 'watch') {
          const field = literalField(node)
          if (field !== undefined) {
            if (setFields.has(field)) {
              context.report({ node, message: MESSAGE })
            }
            watchedFields.add(field)
          }
          return
        }
        if (node.callee.name === 'setValue') {
          const field = literalField(node)
          if (field !== undefined) {
            if (watchedFields.has(field)) {
              context.report({ node, message: MESSAGE })
            }
            setFields.add(field)
          }
        }
      }
    }
  }
}
