/**
 * form state の二重管理の疑いを持つ `useState` を warn するルール
 * (agents/react-form.md「初期値は useState 等で持たず defaultValue を使う」、
 * issue #33 追加 AC「form state の不要な二重管理を可能な範囲で検出する」)。
 *
 * 検出対象は react-hook-form を import し `useForm(...)` を呼ぶ file 内の
 * `useState(<primitive literal>)`(string / number / boolean / 空 array)呼び出し。
 * 初期値を持つ primitive state は form field の mirror として使われやすいため warn に留める。
 *
 * 既知の限界(誤検知を許容する warn 設計):
 * - UI 用の正当な useState(open 状態・トグル等)も同一 shape では区別できない。
 *   例外は disable コメント直前に用途の理由を書き suppression audit で追跡する。
 * - object 初期値・変数初期値は対象外(検出精度が落ちるため)。
 */
import type { CallExpressionNode, ImportDeclarationNode, Rule } from '../types.ts'

const MESSAGE =
  'useForm を使う file で初期値付き useState は form state 二重管理の疑い。defaultValue / defaultValues を使う(agents/react-form.md 参照)'

export const noFormStateDuplicationRule: Rule = {
  meta: {
    docs: {
      description:
        'react-hook-form を使う file 内の primitive literal 初期値付き useState を warn する'
    }
  },
  create(context) {
    if (!context.filename.includes('/packages/client/')) {
      return {}
    }
    let hasRhfImport = false
    let usesUseForm = false

    return {
      ImportDeclaration(node: ImportDeclarationNode) {
        if (node.source.value === 'react-hook-form') {
          hasRhfImport = true
        }
      },
      CallExpression(node: CallExpressionNode) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'useForm') {
          usesUseForm = true
          return
        }
        if (!hasRhfImport || !usesUseForm) {
          return
        }
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'useState') {
          return
        }
        const first = node.arguments[0]
        if (first === undefined) {
          return
        }
        const isPrimitiveLiteral =
          (first.type === 'Literal' &&
            (typeof first.value === 'string' ||
              typeof first.value === 'number' ||
              typeof first.value === 'boolean')) ||
          (first.type === 'ArrayExpression' && first.elements.length === 0)
        if (isPrimitiveLiteral) {
          context.report({ node, message: MESSAGE })
        }
      }
    }
  }
}
