/**
 * lint-rules の全ルールを違反例・準拠例で検証するハーネス。
 * RuleTester.run は失敗時に throw するため、最後まで到達すれば全テスト成功。
 * 実行: `npm run test-lint-rules`(CI: ci-lint-rules.yml)
 */
import { RuleTester } from 'vite-plus/lint/plugins-dev'
import { requireValidatorReturnTypeRule } from './rules/require-validator-return-type.ts'
import { requireHttpExceptionResRule } from './rules/require-httpexception-res.ts'
import { requireValidatorForParamQueryRule } from './rules/require-validator-for-param-query.ts'
import { noProcessEnvOutsideConfigRule } from './rules/no-process-env-outside-config.ts'
import { enforceZodEntrypointRule } from './rules/enforce-zod-entrypoint.ts'
import { enforceLoggerLiteralRule } from './rules/enforce-logger-literal.ts'
import { noAmbiguousFirstRule } from './rules/no-ambiguous-first.ts'
import { noWriteInLoopRule } from './rules/no-write-in-loop.ts'
import { requireWhereOnWriteRule } from './rules/require-where-on-write.ts'
import { noVitestImportRule } from './rules/no-vitest-import.ts'
import { truncateTablesInBeforeAllRule } from './rules/truncate-tables-in-before-all.ts'
import { noMockInGlobalSetupRule } from './rules/no-mock-in-global-setup.ts'
import { noMemoizationHooksRule } from './rules/no-memoization-hooks.ts'
import { noApiCallInUseEffectRule } from './rules/no-api-call-in-use-effect.ts'
import { noServerActionFormsRule } from './rules/no-server-action-forms.ts'
import { noTsNodeLoaderRule } from './rules/no-ts-node-loader.ts'
import { noRhfManualSyncRule } from './rules/no-rhf-manual-sync.ts'
import { noFormStateDuplicationRule } from './rules/no-form-state-duplication.ts'
import { noManualFormResetRule } from './rules/no-manual-form-reset.ts'
import { requireReturnResponseRule } from './rules/require-return-response.ts'
import { noArrowComponentRule } from './rules/no-arrow-component.ts'

const handlerFile = 'packages/api/src/handlers/user/index.ts'
const tester = new RuleTester()

tester.run('require-validator-return-type', requireValidatorReturnTypeRule, {
  valid: [
    // 準拠: コールバックに戻り値型注釈がある
    {
      code: "validator('json', (value): Body => { return parse(value) })",
      filename: handlerFile
    },
    // 対象外: named function への参照(宣言側で注釈を付ける運用)
    { code: "validator('json', parseBody)", filename: handlerFile },
    // 対象外: json/query/param 以外のターゲット
    {
      code: "validator('form', (value) => { return value })",
      filename: handlerFile
    }
  ],
  invalid: [
    {
      code: "validator('json', (value) => { return value })",
      filename: handlerFile,
      errors: 1
    },
    {
      code: "validator('query', function (value) { return value })",
      filename: handlerFile,
      errors: 1
    },
    { code: "validator('param', (value) => value)", filename: handlerFile, errors: 1 }
  ]
})

tester.run('require-httpexception-res', requireHttpExceptionResRule, {
  valid: [
    // 準拠: res 付きなら cause/errors を積んでもクライアントに届く
    {
      code: 'new HTTPException(400, { res: new Response(body), cause: problem })',
      filename: handlerFile
    },
    // 対象外: cause/errors を持たない素の HTTPException
    { code: "new HTTPException(500, { message: 'boom' })", filename: handlerFile }
  ],
  invalid: [
    {
      code: 'new HTTPException(400, { cause: problem })',
      filename: handlerFile,
      errors: 1
    },
    {
      code: 'new HTTPException(400, { errors: fieldErrors })',
      filename: handlerFile,
      errors: 1
    }
  ]
})

tester.run('require-validator-for-param-query', requireValidatorForParamQueryRule, {
  valid: [
    // 準拠: validator を定義し c.req.valid() 経由で取得する
    { code: "const body = c.req.valid('param')", filename: handlerFile },
    // 対象外: req 以外のレシーバ
    { code: 'url.searchParams.query(name)', filename: handlerFile }
  ],
  invalid: [
    { code: "const id = c.req.param('id')", filename: handlerFile, errors: 1 },
    { code: "const page = c.req.query('page')", filename: handlerFile, errors: 1 }
  ]
})

tester.run('no-process-env-outside-config', noProcessEnvOutsideConfigRule, {
  valid: [
    // 準拠: config ファイル内の参照は許可
    { code: 'export const PORT = process.env.PORT', filename: 'packages/api/src/config.ts' },
    {
      code: 'export const API_URI = process.env.API_URI',
      filename: 'packages/client/src/config.server.ts'
    },
    // 対象外: テストファイル
    { code: 'const db = getTestDbClient(process.env)', filename: 'packages/api/src/app.test.ts' }
  ],
  invalid: [
    {
      code: 'const dir = process.env.LOCAL_PROXY_CONFIG_DIR',
      filename: 'packages/api/src/index.ts',
      errors: 1
    },
    {
      code: "const production = process.env.APP_ENV === 'production'",
      filename: 'packages/client/src/constants.ts',
      errors: 1
    }
  ]
})

tester.run('enforce-zod-entrypoint', enforceZodEntrypointRule, {
  valid: [
    // 準拠: client は zod/mini、api は zod
    { code: "import { z } from 'zod/mini'", filename: 'packages/client/src/app/_lib/schema.ts' },
    { code: "import { z } from 'zod'", filename: 'packages/api/src/handlers/user/index.ts' },
    // 対象外: client/api 以外のパッケージ
    { code: "import { z } from 'zod'", filename: 'packages/task/src/tasks/hello/lib.ts' }
  ],
  invalid: [
    {
      code: "import { z } from 'zod'",
      filename: 'packages/client/src/app/_lib/schema.ts',
      errors: 1
    },
    {
      code: "import { z } from 'zod/mini'",
      filename: 'packages/api/src/handlers/user/index.ts',
      errors: 1
    }
  ]
})

const loggerFile = 'packages/api/src/lib/middleware.ts'

tester.run('enforce-logger-literal', enforceLoggerLiteralRule, {
  valid: [
    // 準拠: 第1引数・meta とも object literal(値の型は closed event schema が検査する)
    {
      code: "logger.log({ label: 'access', requestId, body: 'GET /api/user', meta: { method: c.req.method, path: c.req.path, status: c.res.status, duration: 12 } })",
      filename: loggerFile
    },
    // 準拠: error は logger 側の serializeError で安全な shape になる
    {
      code: "logger.error({ label: 'handleError', body: 'failed', error })",
      filename: loggerFile
    },
    // 対象外: logger 以外の呼び出し
    { code: 'client(url, { ...options })', filename: loggerFile },
    // 対象外: テストファイルは runtime の最終防衛を検証するため変数渡しを許す
    {
      code: 'logger.log(leakageFixture)',
      filename: 'packages/api/src/lib/logger/index.test.ts'
    }
  ],
  invalid: [
    // 第1引数の変数渡しは excess property check が効かない
    {
      code: 'logger.log(options)',
      filename: loggerFile,
      errors: 1
    },
    // 第1引数オブジェクトでの spread
    {
      code: "logger.log({ ...base, body: 'x' })",
      filename: loggerFile,
      errors: 1
    },
    // meta の変数渡し
    {
      code: "logger.debug({ body: 'x', meta: metaValues })",
      filename: loggerFile,
      errors: 1
    },
    // meta 内での spread
    {
      code: "logger.log({ body: 'x', meta: { ...payload } })",
      filename: loggerFile,
      errors: 1
    },
    // 第1引数オブジェクトでの computed key
    {
      code: "logger.log({ body: 'x', [key]: value })",
      filename: loggerFile,
      errors: 1
    },
    // meta 内での computed key
    {
      code: "logger.log({ body: 'x', meta: { [key]: value } })",
      filename: loggerFile,
      errors: 1
    }
  ]
})

tester.run('no-ambiguous-first', noAmbiguousFirstRule, {
  valid: [
    // 準拠: 一意な列で絞り込む(limit を付けない)
    {
      code: 'tx.select({ id: tables.user.id }).from(tables.user).where(eq(tables.user.id, id))',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 対象外: 並び順で 1 件を選ぶことが要件(orderBy あり)
    {
      code: 'tx.select().from(tables.user).orderBy(desc(tables.user.created_at)).limit(1)',
      filename: 'packages/api/src/features/user/db.ts'
    },
    {
      code: 'tx.select().from(tables.user).limit(1).orderBy(desc(tables.user.created_at))',
      filename: 'packages/api/src/features/user/db.ts'
    },
    {
      code: 'db.query.user.findFirst({ where, orderBy: [desc(tables.user.created_at)] })',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 対象外: 1 件を特定する取得ではない
    {
      code: 'tx.select().from(tables.user).limit(50)',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 対象外: DB の query ではない limit
    { code: 'limiter.limit(1)', filename: 'packages/api/src/features/user/db.ts' },
    // 限界: limit を付けずに先頭だけを取り出す書き方は、列が一意かを判定できないため検出しない
    {
      code: 'const [row] = await tx.select().from(tables.user).where(eq(tables.user.name, name))',
      filename: 'packages/api/src/features/user/db.ts'
    }
  ],
  invalid: [
    {
      code: 'tx.select().from(tables.user).where(eq(tables.user.name, name)).limit(1)',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    // 外側の query の orderBy は、subquery の limit(1) の並び順を決めない
    {
      code: 'tx.select().from(tables.user).where(eq(tables.user.id, tx.select({ id: tables.post.user_id }).from(tables.post).limit(1))).orderBy(tables.user.id)',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    {
      code: 'db.query.user.findFirst({ where: eq(tables.user.name, name) })',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    {
      code: 'db.query.user.findFirst()',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    // 変数渡しは orderBy の有無を判定できないため違反
    {
      code: 'db.query.user.findFirst(args)',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    }
  ]
})

tester.run('require-where-on-write', requireWhereOnWriteRule, {
  valid: [
    {
      code: "import * as tables from 'shared/src/tables'; await tx.update(tables.user).set({ name }).where(eq(tables.user.id, id))",
      filename: 'packages/api/src/features/user/db.ts'
    },
    {
      code: "import * as tables from 'shared/src/tables'; await tx.delete(tables.user).where(eq(tables.user.id, id)).returning()",
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 準拠: 全行が対象であることを明示している
    {
      code: "import * as tables from 'shared/src/tables'; await tx.delete(tables.user).where(sql`true`)",
      filename: 'packages/task/src/tasks/sweep/index.ts'
    },
    // 対象外: DB 以外の delete / update
    {
      code: "import * as tables from 'shared/src/tables'; cache.delete(key); hash.update(chunk); app.delete('/api/user/:id', handler)",
      filename: 'packages/api/src/handlers/user/index.ts'
    },
    // 限界: table を引数で受け取る場合は検出しない
    {
      code: "import * as tables from 'shared/src/tables'; async function clear(table) { await tx.delete(table) }",
      filename: 'packages/api/src/features/user/db.ts'
    }
  ],
  invalid: [
    {
      code: "import * as tables from 'shared/src/tables'; await tx.update(tables.user).set({ name })",
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    {
      code: "import * as tables from 'shared/src/tables'; await tx.update(tables.user).set({ name }).returning()",
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    {
      code: "import * as tables from 'shared/src/tables'; await tx.delete(tables.user)",
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    // 引数の中の where は、外側の update の対象を絞り込まない
    {
      code: "import * as tables from 'shared/src/tables'; await tx.update(tables.user).set({ name: tx.select().from(tables.post).where(eq(tables.post.id, id)) })",
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    // named import(別名を含む)でも検出する
    {
      code: "import { user, post as postTable } from 'shared/src/tables'; await tx.delete(user); await tx.delete(postTable)",
      filename: 'packages/api/src/features/user/db.ts',
      errors: 2
    }
  ]
})

tester.run('require-return-response', requireReturnResponseRule, {
  valid: [
    // 準拠: return している
    {
      code: 'function GET() { return Response.json({ ok: true }) }',
      filename: 'packages/client/src/app/api/route.ts'
    },
    // 対象外: 変数に入れるケース(既知の限界)
    {
      code: 'function GET() { const res = NextResponse.json({}); return res }',
      filename: 'packages/client/src/app/api/route.ts'
    },
    // 対象外: Response 以外のレシーバ
    { code: 'function f() { body.json() }', filename: 'packages/client/src/app/api/route.ts' }
  ],
  invalid: [
    {
      code: "function GET() { if (!token) { Response.json({ detail: 'x' }, { status: 401 }) } return Response.json({}) }",
      filename: 'packages/client/src/app/api/route.ts',
      errors: 1
    },
    {
      code: 'function GET() { NextResponse.json({}) }',
      filename: 'packages/client/src/app/api/route.ts',
      errors: 1
    }
  ]
})

tester.run('no-arrow-component', noArrowComponentRule, {
  valid: [
    // 準拠: function 宣言
    {
      code: 'export function Button(props: Props) { return <button>{props.label}</button> }',
      filename: 'packages/client/src/app/_components/button.tsx'
    },
    // 対象外: camelCase の Arrow Function(コンポーネントではない)
    {
      code: 'const handleClick = () => { return 1 }',
      filename: 'packages/client/src/app/_components/button.tsx'
    },
    // 対象外: .ts ファイル
    {
      code: 'const Schema = () => { return 1 }',
      filename: 'packages/client/src/app/_lib/schema.ts'
    }
  ],
  invalid: [
    {
      code: 'const Button = (props: Props) => { return <button /> }',
      filename: 'packages/client/src/app/_components/button.tsx',
      errors: 1
    },
    // FC 型注釈と Arrow Function 代入の両方を検出する
    {
      code: 'const Button: React.FC<Props> = (props) => { return <button /> }',
      filename: 'packages/client/src/app/_components/button.tsx',
      errors: 2
    },
    {
      code: 'const Button: FC = function () { return <button /> }',
      filename: 'packages/client/src/app/_components/button.tsx',
      errors: 1
    }
  ]
})

tester.run('no-write-in-loop', noWriteInLoopRule, {
  valid: [
    // 準拠: ループ外のバッチ write
    {
      code: 'async function createUsers(users) { return tx.insert(tables.user).values(users) }',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 対象外: ループ内の read はこのルールの禁止対象ではない(AGENTS.md の禁止対象は INSERT/UPDATE/DELETE)
    {
      code: 'for (const id of ids) { await tx.select().from(tables.user).where(eq(tables.user.id, id)) }',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 対象外: 反復 callback 内に関数 literal を渡しているが write はない
    {
      code: 'const ids = rows.map((row) => row.id)',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 準拠: 件数が決まっている write を並べる(ループではない)
    {
      code: 'await Promise.all([tx.insert(tables.user).values(a), tx.insert(tables.post).values(b)])',
      filename: 'packages/api/src/features/user/db.ts'
    },
    // 対象外: setInterval の callback(周期実行であり反復 write ではない)
    {
      code: 'setInterval(() => { tx.insert(tables.user).values(data) }, 60000)',
      filename: 'packages/task/src/tasks/sweep/index.ts'
    },
    // 限界: callback が変数経由(function literal として見えない)は検出しない
    { code: 'users.forEach(deleteUser)', filename: 'packages/api/src/features/user/db.ts' }
  ],
  invalid: [
    {
      code: 'for (const user of users) { await tx.insert(tables.user).values(user) }',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    {
      code: 'for (const id of ids) { await tx.update(tables.user).set({ name }).where(eq(tables.user.id, id)) }',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    {
      code: 'ids.forEach(async (id) => { await tx.delete(tables.user).where(eq(tables.user.id, id)) })',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    // Promise.all + map の callback 内 write も反復 write
    {
      code: 'await Promise.all(ids.map((id) => tx.delete(tables.user).where(eq(tables.user.id, id))))',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    },
    // execute に渡した raw SQL もループ内で検出
    {
      code: 'while (pending.length) { await db.execute(sql`DELETE FROM sessions WHERE id = ${pending.pop()}`) }',
      filename: 'packages/task/src/tasks/sweep/index.ts',
      errors: 1
    },
    {
      code: 'for (const view of views) { await db.refreshMaterializedView(view) }',
      filename: 'packages/task/src/tasks/sweep/index.ts',
      errors: 1
    },
    // 多重ループでも write 1 件につき 1 報告
    {
      code: 'for (const id of ids) { for (const role of roles) { await tx.insert(tables.user_role).values({ user_id: id, role }).onConflictDoNothing() } }',
      filename: 'packages/api/src/features/user/db.ts',
      errors: 1
    }
  ]
})

tester.run('no-vitest-import', noVitestImportRule, {
  valid: [
    // 準拠: vite-plus/test から import する
    {
      code: "import { test, expect } from 'vite-plus/test'",
      filename: 'packages/api/src/handlers/user/handler.test.ts'
    },
    // 準拠: 型 import は vite-plus/test/node を使う
    {
      code: "import type { TestProject } from 'vite-plus/test/node'",
      filename: 'packages/api/test/globalSetup.ts'
    },
    {
      code: "import * as tables from 'shared/src/tables'",
      filename: 'packages/api/test/seeds/user.ts'
    },
    // 対象外: テストファイル・test/ 配下以外での vitest import(この rule は test 関連だけ見る)
    { code: "import { expect } from 'vitest'", filename: 'packages/bin/src/lib/example.ts' }
  ],
  invalid: [
    {
      code: "import { test } from 'vitest'",
      filename: 'packages/api/src/handlers/user/handler.test.ts',
      errors: 1
    },
    {
      code: "import type { TestCase } from 'vitest'",
      filename: 'packages/api/test/setup.ts',
      errors: 1
    },
    {
      code: "const { expect } = require('vitest')",
      filename: 'packages/api/test/util.ts',
      errors: 1
    },
    {
      code: "const { test } = await import('vitest')",
      filename: 'packages/api/test/util.ts',
      errors: 1
    }
  ]
})

tester.run('truncate-tables-in-before-all', truncateTablesInBeforeAllRule, {
  valid: [
    // 準拠: beforeAll のコールバック内で初期化時に呼ぶ
    {
      code: "beforeAll(async () => {\n  await truncateTables(dbClient, ['user'])\n})",
      filename: 'packages/api/src/handlers/user/handler.test.ts'
    },
    // 対象外: テスト関連以外のファイル
    { code: 'truncateTables(client, [])', filename: 'packages/shared/src/db.ts' }
  ],
  invalid: [
    // test 本文で呼ぶ(同一 worker の他テストのデータを消す)
    {
      code: "test('cleanup', async () => {\n  await truncateTables(dbClient, ['user'])\n})",
      filename: 'packages/api/src/handlers/user/handler.test.ts',
      errors: 1
    },
    {
      code: "beforeEach(async () => {\n  await truncateTables(dbClient, ['user'])\n})",
      filename: 'packages/api/src/handlers/user/handler.test.ts',
      errors: 1
    },
    // ファイルトップレベル
    {
      code: "await truncateTables(dbClient, ['user'])",
      filename: 'packages/api/src/handlers/user/handler.test.ts',
      errors: 1
    },
    // beforeAll の外で helper 経由で呼ぶ
    {
      code: 'async function cleanup() {\n  await truncateTables(dbClient, [])\n}',
      filename: 'packages/api/test/util.ts',
      errors: 1
    }
  ]
})

tester.run('no-mock-in-global-setup', noMockInGlobalSetupRule, {
  valid: [
    // 準拠: 個別テストファイル内の vi.mock は規約どおりの書き方(グローバル setup だけ禁止)
    { code: "vi.mock('console')", filename: 'packages/api/src/lib/logger/index.test.ts' },
    {
      code: 'export async function setup() { return }',
      filename: 'packages/api/test/globalSetup.ts'
    },
    // 対象外: setup 以外の test helper ファイル
    { code: "vi.mock('console')", filename: 'packages/api/test/util.ts' }
  ],
  invalid: [
    {
      code: "vi.mock('./lib/token-verifier', () => { return { verifyToken: () => true } })",
      filename: 'packages/api/test/globalSetup.ts',
      errors: 1
    },
    { code: "vi.doMock('console')", filename: 'packages/api/test/setup.ts', errors: 1 }
  ]
})

tester.run('coding-style/no-memoization-hooks', noMemoizationHooksRule, {
  valid: [
    {
      code: 'const value = 1\nconst items = [value].map((item) => item * 2)\nconsole.log(items)',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // client / spa 以外の package は rule 内 gate で対象外
      code: 'import { useMemo } from "react"\nexport const double = useMemo(() => 2, [])',
      filename: 'packages/api/src/index.ts'
    }
  ],
  invalid: [
    {
      code: 'import { useMemo } from "react"\nconst value = useMemo(() => 1, [])\nconsole.log(value)',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    },
    {
      code: 'import { useCallback } from "react"\nconst handler = useCallback(() => {}, [])\nconsole.log(handler)',
      filename: 'packages/spa/app/routes/users.tsx',
      errors: 1
    }
  ]
})

tester.run('coding-style/no-api-call-in-use-effect', noApiCallInUseEffectRule, {
  valid: [
    {
      // DOM listener の後始末は effect の正当な用途
      code: 'import { useEffect } from "react"\nuseEffect(() => {\n  const onKey = (event: KeyboardEvent) => {\n    console.log(event.key)\n  }\n  window.addEventListener("keydown", onKey)\n}, [])',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      code: 'import { useEffect } from "react"\nuseEffect(() => { console.log("mounted") }, [])',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // effect 外の API 呼び出しは対象外(event handler 経由の正規パターン)
      code: 'const submit = async () => {\n  const res = await fetch("/proxy/api/users")\n  return res\n}',
      filename: 'packages/client/src/app/login/page.tsx'
    },
    {
      // client / spa 以外は rule 内 gate で対象外
      code: 'useEffect(() => { fetch("/internal") }, [])',
      filename: 'packages/api/src/index.ts'
    }
  ],
  invalid: [
    {
      code: 'import { useEffect } from "react"\nuseEffect(() => { fetch("/api/users") }, [])',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    },
    {
      code: 'import { useEffect } from "react"\nuseEffect(() => { client("/users", "GET") }, [])',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    },
    {
      // effect 内の local async helper 経由でも API 入口の直接呼び出しなら検出する
      code: 'import { useEffect } from "react"\nuseEffect(() => {\n  async function load() {\n    await fetcher(getUsers)(1)\n  }\n  load()\n}, [])',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    },
    {
      code: 'import { useEffect } from "react"\nuseEffect(() => { api.users() }, [])',
      filename: 'packages/spa/app/routes/users.tsx',
      errors: 1
    }
  ]
})

tester.run('coding-style/no-server-action-forms', noServerActionFormsRule, {
  valid: [
    {
      // React Hook Form + イベントハンドラは正規パターン
      code: 'import { useForm } from "react-hook-form"\nfunction SignUpForm() {\n  const { handleSubmit } = useForm()\n  return <form onSubmit={handleSubmit(() => {})}>x</form>\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // action の string literal は plain HTML POST なので現時点の対象外
      code: 'export const el = <form action="/proxy/users"><input /></form>',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    }
  ],
  invalid: [
    {
      code: 'const [state, action, isPending] = useActionState(createUser, initialState)',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    },
    {
      code: 'export const el = <form action={createUserAction}><input /></form>',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    },
    {
      code: 'const [state, action] = useActionState(searchUsers, initialState)',
      filename: 'packages/spa/app/routes/users.tsx',
      errors: 1
    }
  ]
})

tester.run('coding-style/no-ts-node-loader', noTsNodeLoaderRule, {
  valid: [
    {
      code: 'import fs from "node:fs"\nconsole.log(fs)',
      filename: 'packages/api/src/index.ts'
    },
    {
      code: 'const mod = await import("./local-helper.ts")\nconsole.log(mod)',
      filename: 'packages/task/src/index.ts'
    }
  ],
  invalid: [
    {
      code: 'require("ts-node/register")',
      filename: 'packages/task/src/index.ts',
      errors: 1
    },
    {
      code: 'import "tsx"',
      filename: 'packages/api/src/index.ts',
      errors: 1
    },
    {
      code: 'import tsNode from "ts-node"',
      filename: 'packages/bin/src/index.ts',
      errors: 1
    },
    {
      code: 'const loader = await import("esbuild-register")\nconsole.log(loader)',
      filename: 'packages/client/src/app/_lib/local.ts',
      errors: 1
    },
    {
      code: 'require("@swc/register")',
      filename: 'packages/api/src/index.ts',
      errors: 1
    }
  ]
})

tester.run('coding-style/no-rhf-manual-sync', noRhfManualSyncRule, {
  valid: [
    {
      // 準拠: register 直接 bind
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { register } = useForm()\n  return <input {...register("name")} />\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // 準拠: watch のみを表示目的で読む
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { watch } = useForm()\n  return watch("email")\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // 準拠: 異なる field 同士の watch / setValue は手動同期ではない
      code: 'import { useForm, useWatch } from "react-hook-form"\nfunction F() {\n  const { watch, setValue } = useForm()\n  watch("a")\n  setValue("b", 1)\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // 対象外(既知の限界): 引数なし watch() と setValue の併用は検出しない
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { watch, setValue } = useForm()\n  const all = watch()\n  setValue("x", 1)\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx'
    },
    {
      // 対象外: client 固有 rule は client のみに適用(spa では無効)
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { watch, setValue } = useForm()\n  watch("email")\n  setValue("email", 1)\n}',
      filename: 'packages/spa/app/routes/users.tsx'
    }
  ],
  invalid: [
    {
      // watch → setValue の順で同じ field 名
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { watch, setValue } = useForm()\n  const v = watch("email")\n  setValue("email", v)\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    },
    {
      // setValue → watch の順でも検出(後方に出現した側を報告)
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { watch, setValue } = useForm()\n  setValue("email", 1)\n  watch("email")\n}',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    },
    {
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { watch, setValue } = useForm()\n  watch("email")\n  watch("name")\n  setValue("email", 1)\n  setValue("name", 2)\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 2
    }
  ]
})

tester.run('coding-style/no-form-state-duplication', noFormStateDuplicationRule, {
  valid: [
    {
      // 対象外: react-hook-form を import しない file
      code: 'const [open, setOpen] = useState(false)',
      filename: 'packages/client/src/app/_components/button.tsx'
    },
    {
      // 準拠: form 初期値は defaultValues、useState は object 初期値(UI state)
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { register } = useForm({ defaultValues: { email: "" } })\n  const [ui, setUi] = useState({ step: 0 })\n  return register\n}',
      filename: 'packages/client/src/app/signup/page.tsx'
    },
    {
      // 対象外: 初期値が変数参照
      code: 'import { useForm } from "react-hook-form"\nfunction F({ initial }) {\n  useForm()\n  const [v] = useState(initial)\n  return v\n}',
      filename: 'packages/client/src/app/signup/page.tsx'
    },
    {
      // 対象外: 引数なし useState()
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  useForm()\n  const [v] = useState()\n  return v\n}',
      filename: 'packages/client/src/app/signup/page.tsx'
    }
  ],
  invalid: [
    {
      // form field mirror の典型: 空 string 初期値
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { register, setValue } = useForm()\n  const [name, setName] = useState("")\n  return [register, setValue, name, setName]\n}',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    },
    {
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  useForm()\n  const [count, setCount] = useState(0)\n  return [count, setCount]\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    },
    {
      // checkbox collection を useState で二重管理する疑い
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  useForm()\n  const [tags, setTags] = useState([])\n  return [tags, setTags]\n}',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    }
  ]
})

tester.run('coding-style/no-manual-form-reset', noManualFormResetRule, {
  valid: [
    {
      // 準拠: reset を呼ばず key 更新で再マウントする運用
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { register } = useForm()\n  return register\n}',
      filename: 'packages/client/src/app/signup/page.tsx'
    },
    {
      // 対象外: 引数付き(部分 reset)は component remount 方針と衝突しない
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { reset } = useForm()\n  reset({ email: true })\n}',
      filename: 'packages/client/src/app/signup/page.tsx'
    },
    {
      // 対象外: useForm 由来でない reset 識別子
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  useForm()\n  reset()\n}',
      filename: 'packages/client/src/app/signup/page.tsx'
    },
    {
      // 対象外: client 固有 rule は client のみに適用
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { reset } = useForm()\n  reset()\n}',
      filename: 'packages/spa/app/routes/users.tsx'
    }
  ],
  invalid: [
    {
      //  destructuring 由来の reset() 手動呼び出し
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { reset } = useForm()\n  reset()\n}',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    },
    {
      // formApi member 経由の reset()
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const form = useForm()\n  form.reset()\n}',
      filename: 'packages/client/src/app/signup/page.tsx',
      errors: 1
    },
    {
      // 別名 destructuring も追跡
      code: 'import { useForm } from "react-hook-form"\nfunction F() {\n  const { reset: clearForm } = useForm()\n  clearForm()\n}',
      filename: 'packages/client/src/app/_components/guard-test.tsx',
      errors: 1
    }
  ]
})

console.log('lint-rules: all rule tests passed')
