/**
 * form reset のための `reset()` 手動呼び出しを warn するルール
 * (agents/react-form.md「フォーム全体のリセットは reset() の手動呼び出しではなく、
 * key を更新してコンポーネントごと再マウントする方式を優先」、issue #33 追加 AC)。
 *
 * 検出対象は react-hook-form を import した file で、
 * - `const { reset, ... } = useForm()` の reset を引数なしで呼ぶ
 * - `const form = useForm()` に対して `form.reset()` と引数なしで呼ぶ
 * パターン。`reset({ ... })` のような引数付き(部分 reset)は対象外。
 *
 * 既知の限界:
 * - reset の再代入・別スコープ経由の呼び出しは追跡しない。
 * - 意図的な全体 reset(例: 明示的な「クリア」ボタン)も warn になる。例外は disable
 *   コメント直前に理由を書き suppression audit で追跡する(component remount 方針との
 *   整合を確認する目的の warn)。
 */
import type {
  CallExpressionNode,
  ImportDeclarationNode,
  Rule,
  VariableDeclaratorNode
} from '../types.ts'

const MESSAGE =
  'reset() の手動呼び出しの代わりに key 更新による再マウントを優先する(agents/react-form.md 参照)'

export const noManualFormResetRule: Rule = {
  meta: {
    docs: {
      description:
        'react-hook-form の reset() 引数なし呼び出し(useForm 由来の識別子・formApi member)を warn する'
    }
  },
  create(context) {
    if (!context.filename.includes('/packages/client/')) {
      return {}
    }
    let hasRhfImport = false
    const resetNames = new Set<string>()
    const formApiNames = new Set<string>()

    const isUseFormCall = (init: VariableDeclaratorNode['init']) => {
      return (
        init != null &&
        init.type === 'CallExpression' &&
        ((init.callee.type === 'Identifier' && init.callee.name === 'useForm') ||
          (init.callee.type === 'MemberExpression' &&
            init.callee.property.type === 'Identifier' &&
            init.callee.property.name === 'useForm'))
      )
    }

    return {
      ImportDeclaration(node: ImportDeclarationNode) {
        if (node.source.value === 'react-hook-form') {
          hasRhfImport = true
        }
      },
      VariableDeclarator(node: VariableDeclaratorNode) {
        if (!isUseFormCall(node.init)) {
          return
        }
        if (node.id.type === 'ObjectPattern') {
          for (const property of node.id.properties) {
            if (
              property.type === 'Property' &&
              property.key.type === 'Identifier' &&
              property.key.name === 'reset'
            ) {
              // `const { reset } = useForm()` と `const { reset: resetForm } = useForm()` 両方を追う
              if (property.value.type === 'Identifier') {
                resetNames.add(property.value.name)
              } else {
                resetNames.add('reset')
              }
            }
          }
        } else if (node.id.type === 'Identifier') {
          formApiNames.add(node.id.name)
        }
      },
      CallExpression(node: CallExpressionNode) {
        if (!hasRhfImport || node.arguments.length !== 0) {
          return
        }
        if (node.callee.type === 'Identifier' && resetNames.has(node.callee.name)) {
          context.report({ node, message: MESSAGE })
          return
        }
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'Identifier' &&
          formApiNames.has(node.callee.object.name) &&
          node.callee.property.type === 'Identifier' &&
          node.callee.property.name === 'reset'
        ) {
          context.report({ node, message: MESSAGE })
        }
      }
    }
  }
}
