# Testing Guidelines

`*.test.ts`、およびテスト補助ファイル(`test/` 配下の setup / globalSetup 等)を新規作成・編集するときに参照する。

## import 元

- テストコードは `vitest` ではなく `vite-plus/test`(`TestProject` 等の型は `vite-plus/test/node`)から import する。vp は vitest 互換のテストランナーを内部に持つが `vitest` パッケージ自体には依存しないため `node_modules` に実体がなく、`vitest` を devDependency として追加すると vp 内部バージョンとの二重管理・ズレが生じる。`vitest` 直接 import は `coding-style/no-vitest-import`(`vite.config.ts` の `lint.overrides`。テストファイルと `test/` helper に適用)で機械的に error 化済み

## 並列実行への耐性

DB を使うテストは vitest の worker 単位で並列実行される(`VITEST_POOL_ID` で worker ごとに DB が分離される)。同一 worker 内の複数テストファイル間の干渉を防ぐため:

- seed データの識別子には vitest fixture 経由で受け取れる `task.id` を prefix として使う(テストごとに一意になるため、並列実行時の衝突を避けられる)
- `beforeAll` で複数テストが共有する seed を作らない(片方のテストが依存するデータを別テストが変更・削除すると、実行順序に依存する不安定なテストになる)
- 件数(`count` / `length`)を assertion に使わない(他のテストが作ったデータが残っていると期待値が変わる。`prefix` で絞り込んだ上で個別の値を検証する)
- `describe` を使わない(共通の `beforeEach` / `beforeAll` スコープを作る誘因になり、上記の共有 seed 問題を招きやすいため。フラットな `test()` を使う)
  - この規約は `vite.config.ts` の `lint.overrides`(`*.test.ts` に対して `no-restricted-imports` で `vite-plus/test` からの `describe` import を error にする)で機械的に強制している
- `truncateTables` は `beforeAll` のコールバック内でのみ呼ぶ(`beforeEach` 等で呼ぶと、同一 worker 内で並行実行される他テストのデータまで消してしまう)。呼び出し位置の制限は `coding-style/truncate-tables-in-before-all` で機械的に error 化済み
- グローバルな setup(`setupFiles` の `test/setup.ts`、`globalSetup` の `test/globalSetup.ts` 等)でモジュールをモックしない。全テストに効くモックは依存関係を見えなくし、特定のテストで実物が必要になったときに外しにくい。共有したいモックは mock factory 関数(`vi.mock` に渡すコールバック)を export し、各テストファイル側で個別に `vi.mock` を呼ぶ。global setup での `vi.mock` 定義は `coding-style/no-mock-in-global-setup` で機械的に禁止済み(個別テストファイル内の `vi.mock` は規約どおりの書き方のため対象外)
- pagination の検証のためだけに大量データを投入しない(実行コストが増えるだけでなく、他テストとのデータ競合リスクも増える。境界値(0件/1件/上限+1件など)を少数のデータで検証する)

## 固定 unique 値を使わざるを得ない場合

一意制約のあるカラムに固定値(enum の特定の値など)を使わざるを得ず、`prefix` で一意化できない場合は、「指定した集合だけが存在する状態」へ収束させるイディオムを使う(既存データの削除 → 指定集合の作成、を毎回行うことで宣言順に依存しない):

```ts
await dbClient.delete(tables.xxx).where(notInArray(tables.xxx.key, desiredKeys))
await dbClient.insert(tables.xxx).values(desiredRows).onConflictDoNothing()
```

## seed factory 規約

table 1 つにつき `test/seeds/<table>.ts` を 1 ファイル用意し、`test/seeds/index.ts` から barrel export する。

- シグネチャは `(seed: Partial<typeof tables.<table>.$inferSelect>, prefix: string = '') => ...` の 2 引数で統一する
- unique 制約のあるカラム・識別に使うカラムには `prefix` と `randomUUID()` を前置し、テスト間の値衝突を避ける
- 個別指定が無いフィールドは `??` でデフォルト値を補う
- 戻り値には `satisfies Omit<typeof tables.<table>.$inferSelect, 'id'>` を付け、カラムの指定漏れを tsc の時点で検出する(スキーマにカラムが追加されたのに factory 側の更新を忘れる、という事故を防ぐ)。`$inferInsert` は既定値のあるカラムを省略できる型なので、指定漏れを検出できない

```ts
import { randomUUID } from 'node:crypto'
import type * as tables from 'shared/src/tables'

export function createUserSeed(
  seed: Partial<typeof tables.user.$inferSelect>,
  prefix: string = ''
) {
  const random = randomUUID()
  const now = new Date()

  return {
    name: seed.name ? `${prefix}_${seed.name}` : `${prefix}_${random}`,
    created_at: seed.created_at ?? now,
    updated_at: seed.updated_at ?? now
  } satisfies Omit<typeof tables.user.$inferSelect, 'id'>
}
```

呼び出し側では既存の `task.id` prefix 規約(並列実行時の衝突回避)をそのまま `prefix` 引数に渡す: `createUserSeed({ name: 'user1' }, task.id)`。

## 型テストヘルパー

型レベルのアサーションが必要になったときのために、`Assert<Cond extends true, Msg extends string = 'assertion failed'>` / `Equals<A, B>` のような型ヘルパーを用意しておくと、ランタイムの `expect` では検証しにくい「導出された型が期待どおりか」を tsc に検証させられる(必要になった時点で導入すればよく、先回りして作らない)。
