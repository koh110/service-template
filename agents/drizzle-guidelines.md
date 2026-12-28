# Drizzle Guidelines

`packages/shared/src/tables.ts`(table・外部キー・列)を編集するとき、または DB アクセスを行う関数を追加/変更するときに参照する。

## table 定義

- 外部キーの `onDelete` は関係性に応じて明示する(省略すると `no action` になる)
  - 所有関係(親を消したら子も消えてよい): `cascade`
  - 任意の外部キー(親が消えても子は残ってよい): `set null`
  - マスタ参照(参照先が使われている間は消せない): `restrict`
- ステータス等の区分値を Boolean / Int で表現しない。将来値が増えうる区分には `pgEnum` を使う
- 日時の列には `$defaultFn(currentTime)` を付け、更新日時の列には `$onUpdate(currentTime)` も付ける。DB の `now()` だけに任せると、session の timezone の分だけずれた値が入る(理由は `tables.ts` のコメント参照)
  - どちらも drizzle の `insert` / `update` でだけ働く。`execute` で直接 SQL を実行する場合は日時も自分で渡す

## query

- DB アクセスを行う関数は、接続と transaction のどちらも渡せる引数を 1 つ受け取り、型は実際に使う method だけを `Pick` で要求する(例: `db: Pick<ReturnType<typeof createDb>, 'select' | 'update'>`)。client の型をそのまま引数型にすると、テストでの mock 実装がフル実装を要求されて肥大化する
  - 複数の write をまとめる関数は、受け取った引数の `transaction()` を使う。transaction を渡された場合は savepoint になり、呼び出し側の transaction と一緒に確定・取り消しされる
- 一意な値で 1 件を特定する場合は、主キーか一意制約のある列で絞り込み、`const [row] = await ...` で受け取る。`limit(1)` や `findFirst` は、複数行に一致しても気付けないので使わない。「一意であるはずの条件に一意制約が無い」状態は設計不整合であり、スキーマ側を見直す。使ってよいのは「並び順(`orderBy`)で 1 件を選ぶこと自体が要件」の場合のみ(例: 最新の 1 件を取る)
  - lint(`coding-style/no-ambiguous-first`)が `orderBy` を伴わない `limit(1)` / `findFirst` を検出する。`limit` を付けずに先頭だけを受け取る書き方は、列が一意かどうかを判定できないため検出できない
- `update` / `delete` には必ず `where` を付ける。付け忘れても型エラーにならず、全行が対象になる。全行が対象であることが要件なら `` where(sql`true`) `` と書いて意図を示す
  - lint(`coding-style/require-where-on-write`)が検出する。table を引数や変数で受け取る場合は検出できない
- ループ内部で DB write を繰り返して実行しない(AGENTS.md)。`values()` に配列を渡す、`inArray` で対象をまとめるなどで 1 回にするか、write をループ外で実行する
  - lint(`coding-style/no-write-in-loop`)が、ループ(for / while 等)と配列反復メソッド(`forEach` / `map` 等)の callback 内側の write(`execute` 含む)を検出する。再帰や変数経由 callback 間接 write は検出できない
- `values([])` と、値が全て `undefined` の `set()` は実行時に例外になる。空になりうる場合は先に調べる
- SELECT では引数無しの `select()`(全カラム取得)を避け、`select({ id: tables.user.id })` のように必要なカラムだけを取得する(不要なカラムの転送と、カラム追加時に意図せずレスポンスへ漏れる事故を防ぐ。結果の型は推論される)
- 一意にするためだけに内部レコード ID(連番の `id` 等)を API の入力として公開しない。利用者が選ぶドメイン上の識別子(コード・メールアドレス等)を受け取り、サーバー側でその識別子の一意制約を使って内部レコードを解決する

## migration

- `tables.ts` を変更したら `npm run db-generate -w shared -- --name <name>` で migration を生成し、`npm run db-migrate -w shared` でローカルの DB に適用する。生成は適用と別の操作なので、忘れると DB に反映されない(`npm run db-validate -w shared` で検出できる)
- SQL は手書きせず、必ず生成する(`tables.ts` と migration 履歴の乖離を防ぐ)。`0000_init.sql` の `IF NOT EXISTS` だけは例外で、理由はファイル内のコメント参照
- 適用済みの migration は編集しない。並行する branch で migration を作った場合は、後から merge する側が最新の main の上で生成し直す。drizzle の migrator はどちらも適用せずに成功扱いにするため、`migrateDb`(`packages/shared/src/migrate.ts`)が検出して失敗させている
- migration ファイル(`packages/shared/drizzle/*.sql`)内で seed データの INSERT を行わない。seed 投入は migration とは別の仕組み(`npm run seed`)で行う
