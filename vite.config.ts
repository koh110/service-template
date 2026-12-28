import { defineConfig } from 'vite-plus'

export default defineConfig({
  fmt: {
    ignorePatterns: ['**/dist/**'],
    singleQuote: true,
    semi: false,
    trailingComma: 'none'
  },
  lint: {
    // 生成物(openapi-typescript の出力)は生成器の書式に従うため対象外にする
    ignorePatterns: ['**/dist/**', '**/src/generated/**'],
    // api の handler / validator 実装規約(agents/api-contract.md)を機械的に強制する
    // カスタム JS plugin。ルールの有効化(severity)は overrides 側で
    // packages/api/src 配下に限定して行う(他パッケージでは無効のまま)。
    jsPlugins: ['./lint-rules/index.ts', './lint-rules/coding-style.ts'],
    rules: {
      // AGENTS.md の TypeScript / JavaScript Guidelines を機械的に強制する。
      // type assertion は外部境界(JSON.parse の結果など)でどうしても必要な箇所に限り、
      // disable コメントに理由を書いて許容する。`as const` は対象外。
      'typescript/no-explicit-any': 'error',
      'typescript/consistent-type-definitions': ['error', 'type'],
      'typescript/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      'arrow-body-style': ['error', 'always'],
      // 認証のローカルスタブ実装(local-provider/local-verifier)への import が
      // 存在する間は warning を出す。実プロバイダに差し替えて import が無くなれば消える。
      // 相対パスの深さやファイルの移動に影響されないよう name(完全一致)ではなく
      // patterns(glob)で判定する。
      'no-restricted-imports': [
        'warn',
        {
          patterns: [
            {
              group: ['**/local-provider'],
              message:
                'ローカルスタブの認証プロバイダ(localAuthProvider)を使用しています。本番投入前に実プロバイダへ差し替えてください。'
            },
            {
              group: ['**/local-verifier', '**/local-verifier.js'],
              message:
                'ローカルスタブのトークン検証(localTokenVerifier)を使用しています。本番投入前に実プロバイダへ差し替えてください。'
            }
          ]
        }
      ]
    },
    overrides: [
      {
        // パッケージ横断のコーディング規約(AGENTS.md)。config/test ファイルの除外は
        // ルール実装側(lint-rules/rules/)がファイル名で判定する。
        files: [
          'packages/api/src/**',
          'packages/client/src/**',
          'packages/spa/app/**',
          'packages/spa/src/**',
          'packages/task/src/**'
        ],
        rules: {
          'coding-style/no-process-env-outside-config': 'error',
          'coding-style/enforce-zod-entrypoint': 'error',
          'coding-style/require-return-response': 'error',
          'coding-style/no-arrow-component': 'error'
        }
      },
      {
        // DB アクセスするパッケージ(agents/drizzle-guidelines.md)。
        files: ['packages/api/src/**', 'packages/task/src/**'],
        rules: {
          'coding-style/no-ambiguous-first': 'error',
          'coding-style/no-write-in-loop': 'error',
          'coding-style/require-where-on-write': 'error'
        }
      },
      {
        // structured logging の規約(agents/logging.md)。logger を持つ
        // api/client/task では console を logger 実装だけに閉じ込め、logger の
        // 引数は closed event schema の型検査(excess property check)が確実に
        // 効く object literal に限定する。
        files: ['packages/api/src/**', 'packages/client/src/**', 'packages/task/src/**'],
        rules: {
          'coding-style/enforce-logger-literal': 'error',
          'no-console': 'error'
        }
      },
      {
        // logger 実装本体だけが console へ書き出す(structured log の単一入口)。
        files: [
          'packages/api/src/lib/logger/index.ts',
          'packages/client/src/app/_lib/logger/index.ts',
          'packages/task/src/lib/logger/index.ts'
        ],
        rules: {
          'no-console': 'off'
        }
      },
      {
        files: ['**/*.test.ts', '**/*.test.tsx'],
        rules: {
          // テストは logger の出力先である console を spy/assert するため対象外にする
          // (enforce-logger-literal 側の除外はルール実装がファイル名で判定する)。
          'no-console': 'off',
          // 並列耐性テストの規約(AGENTS.md 参照)として describe() を禁止する。
          // 一時的な reminder ではなく恒久的なコーディング規約のため error にする。
          'no-restricted-imports': [
            'error',
            {
              paths: [
                {
                  name: 'vite-plus/test',
                  importNames: ['describe'],
                  message:
                    'describe() は並列耐性テストの規約に反します(AGENTS.md 参照)。フラットな test() を使ってください。'
                }
              ]
            }
          ]
        }
      },
      {
        // testing guidelines(agents/testing-guidelines.md)の機械化: import 元(vitest 直接 import 禁止)、
        // truncateTables の呼び出し位置(beforeAll 限定)、global setup の vi.mock 禁止。
        // テストファイルと test helper(packages/<pkg>/test/ 配下)に適用する。各ルールの適用可否の
        // 最終判定はルール実装側(lint-rules/rules/)がファイル名で行う。
        files: ['**/*.test.ts', '**/*.test.tsx', 'packages/*/test/**'],
        rules: {
          'coding-style/no-vitest-import': 'error',
          'coding-style/truncate-tables-in-before-all': 'error',
          'coding-style/no-mock-in-global-setup': 'error'
        }
      },
      {
        // validator コールバックの戻り値型注釈、req.param()/req.query() 直接呼び出し禁止は
        // handler の実装規約(agents/api-contract.md)であるため handlers 配下に限定する。
        files: ['packages/api/src/handlers/**'],
        rules: {
          'api-contract/require-validator-return-type': 'error',
          'api-contract/require-validator-for-param-query': 'error'
        }
      },
      {
        // HTTPException は features/lib 等 handlers 外からも投げうるため api パッケージ全体に適用する。
        files: ['packages/api/src/**'],
        rules: {
          'api-contract/require-httpexception-res': 'error'
        }
      },
      {
        // AGENTS.md の React / TypeScript Guidelines の guard(issue #33)。
        // useMemo/useCallback 回避は「パフォーマンス問題時だけ」の例外guidelineなので warn
        // (例外は理由付き disable コメントで許可し suppression audit で追跡)。
        // useEffect 内 API 呼び出し、Server Action フォーム、ts-node loader は明確な違反なので error。
        // useMemo/useCallback とフォーム/effect guard 自体は client/spa の rule 内 gate で限定する。
        files: [
          'packages/api/src/**',
          'packages/client/src/**',
          'packages/spa/app/**',
          'packages/spa/src/**',
          'packages/task/src/**'
        ],
        rules: {
          'coding-style/no-memoization-hooks': 'warn',
          'coding-style/no-api-call-in-use-effect': 'error',
          'coding-style/no-server-action-forms': 'error',
          'coding-style/no-ts-node-loader': 'error'
        }
      },
      {
        // React Hook Form 規約(agents/react-form.md、issue #33 追加 AC)。
        // client 固有 rule なので client のみに適用する(AC「client 固有 rule は
        // client のみに適用する」)。watch+setValue 手動同期は明確な違反なので error、
        // useState 二重管理と reset() 手動呼び出しは例外し得る warn。
        files: ['packages/client/src/**'],
        rules: {
          'coding-style/no-rhf-manual-sync': 'error',
          'coding-style/no-form-state-duplication': 'warn',
          'coding-style/no-manual-form-reset': 'warn'
        }
      }
    ]
  }
})
