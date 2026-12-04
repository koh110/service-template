/**
 * Node.js 実行での ts-node 系 loader library import を禁止するルール(AGENTS.md の
 * TypeScript Guidelines「Node.jsで実行する場合は ts-node などのライブラリを利用を禁止し
 * strip-types を利用する」、issue #33 の「import policy」)。
 *
 * static import / `require(...)` / dynamic import のいずれも検査する。
 * 検出対象は package 名 prefix が `ts-node` / `ts-node-dev` / `tsx` / `@swc/register` /
 * `esbuild-register` / `@babel/register` の import specifier。
 */
import type { Rule } from '../types.ts'

const LOADER_PATTERN = /^(ts-node|tsx|@swc\/register|esbuild-register|@babel\/register)/

const MESSAGE =
  'Node.js 実行には strip-types を使う。ts-node 系 loader library を import しない(agents/lint-rules.md 参照)'

function isLoaderSource(value: unknown): boolean {
  return typeof value === 'string' && LOADER_PATTERN.test(value)
}

export const noTsNodeLoaderRule: Rule = {
  meta: {
    docs: {
      description: 'ts-node / tsx / register 系 loader library の import・require を禁止する'
    }
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (isLoaderSource(node.source.value)) {
          context.report({
            node,
            message: MESSAGE
          })
        }
      },
      CallExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          node.arguments[0] !== undefined &&
          node.arguments[0].type === 'Literal' &&
          isLoaderSource(node.arguments[0].value)
        ) {
          context.report({
            node,
            message: MESSAGE
          })
        }
      },
      ImportExpression(node) {
        if (node.source.type === 'Literal' && isLoaderSource(node.source.value)) {
          context.report({
            node,
            message: MESSAGE
          })
        }
      }
    }
  }
}
