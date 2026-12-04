/**
 * Server Action 風のフォームパターンを禁止するルール(issue #33 の対象候補)。
 *
 * 本 repo のフォームは React Hook Form + イベントハンドラ(agents/react-form.md)、
 * 変更系 API は proxy 経由(AGENTS.md React Guidelines)が規約のため、
 * `useActionState` と `<form action={...}>`(expression 値)は使わない。
 *
 * 検出対象:
 * - `useActionState(...)` の呼び出し
 * - `<form>` の `action` 属性に JSXExpressionContainer(`action={serverAction}`)が渡されている
 *
 * 意図的な対象外: `<form action="/proxy/...">` のような string literal は plain HTML POST のため
 * 現時点では対象外(expression 値だけを検出する)。
 */
import type { Rule } from '../types.ts'

const REACT_PACKAGES = ['/packages/client/', '/packages/spa/']

const HOOK_MESSAGE =
  'useActionState は使わない。フォームは React Hook Form、変更系は proxy 経由(agents/react-form.md 参照)'
const FORM_MESSAGE =
  '<form action={...}> の expression 値(Server Action パターン)は使わない。React Hook Form + イベントハンドラで書く(agents/react-form.md 参照)'

export const noServerActionFormsRule: Rule = {
  meta: {
    docs: {
      description: 'useActionState と `<form action={...}>` を禁止する'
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
        if (node.callee.type === 'Identifier' && node.callee.name === 'useActionState') {
          context.report({
            node,
            message: HOOK_MESSAGE
          })
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'form') {
          return
        }
        for (const attribute of node.attributes) {
          if (
            attribute.type === 'JSXAttribute' &&
            attribute.name.type === 'JSXIdentifier' &&
            attribute.name.name === 'action' &&
            attribute.value !== null &&
            attribute.value.type === 'JSXExpressionContainer'
          ) {
            context.report({
              node: attribute,
              message: FORM_MESSAGE
            })
          }
        }
      }
    }
  }
}
