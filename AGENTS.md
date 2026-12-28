# AGENTS.md

## dev

- 作業開始前に必ず実行: `[ -f .env ] || bash init.sh`
  - root の `.env` の有無が「ローカル環境が初期化済みか」の唯一の判定基準。存在しなければ `init.sh` を実行してから作業を始める
  - `init.sh` は `npm i` → `npm run init`(ブランチ名から `COMPOSE_PROJECT_NAME` を生成)→ `docker compose up -d --wait` → migration → `shared` の build まで行う
  - worktree を削除する前には `cleanup.sh` を実行すること(孤児コンテナ/ネットワークが残るのを防ぐ)。DB データは named volume に残るので、完全にリセットしたい場合は `docker compose down -v` を使う
- use npm workspaces
- 機械的に検査できる規約は自然言語ではなく lint(root `vite.config.ts` + `lint-rules/`)で強制し、このファイルには書かない。`lint-rules/` を変更したら `npm run test-lint-rules`(違反例・準拠例のハーネス)を通すこと
- lint のカスタムルールは `lint-rules/` に置く(追加・変更時は `agents/lint-rules.md` を読む。api の handler / validator 固有ルールは `agents/api-contract.md` を読む)
- O(N) となる処理を避け、O(1) となるように処理を記述する
- 実装完了の条件: 変更したパッケージに対応する CI ワークフロー(`.github/workflows/ci-{api,client,shared,task}.yml`)に書かれているコマンドをローカルで実行し、build/lint/test がエラーなく通ること。CI と異なるコマンドを実行して「通った」と判断しない
- 特定の作業をするときだけ必要な詳細ガイドラインは `agents/` 配下に置き、この AGENTS.md からは「いつ読むか」を1行で指す

## Logging Guidelines

- `logger.*` を呼ぶとき、logger / redact 実装や access log / error handler を変更するときは `agents/logging.md` を読む(console の単一入口、sensitive field の redaction、error の安全な serialize、requestId の引き回し)

## Monorepo Guidelines

- 複数パッケージ(api/bin/client/shared)の実装がたまたま似ていても、それだけを理由に共通化しない(ルートに tsconfig.base.json を作って extends させる、logger/fetcher のような実装コードを shared に抽出する、など)
- 各パッケージは実行コンテキストが異なる(Node ESM バックエンド、Next.js フロントエンド、dev専用CLI 等)。今の実装が偶然似ている・フレームワーク非依存に書けているとしても、それは本質的な共通性の証明にはならない。重複を許容し、各パッケージを自己完結させる
- shared に置いてよいのは、API契約やDBスキーマのようにフレームワーク・実装に関わらず常に同一であるべきもの(生成された OpenAPI schema 型、Drizzle の table 定義と client、Result 型など)に限る
- 共通化を提案する前に「client パッケージが全く別のフレームワークで書き直されたら、この共通化は成立するか?」と自問する

## JavaScript Guiedelines

- import/requireは相対パスを利用する

## React Guidelines

- 以下のガイドラインに従う
  - https://react.dev/learn/you-might-not-need-an-effect
- useEffectを変更検知で利用することを禁じる
- useEffect 内で API を呼ぶパターンは lint で機械化済み(`coding-style/no-api-call-in-use-effect`。GET は Server Actions、変更系はイベントハンドラから呼ぶ。agents/lint-rules.md 参照)
- `useCallback`, `useMemo` の使用は lint が warn する。パフォーマンス問題を実測した場合だけ使い、例外の書き方は agents/lint-rules.md 参照
- コンポーネント表示/非表示の制御はActivityを利用する
  - 例外: `null` から non-null への型の絞り込みが必要なケースは Activity を使わず条件付きレンダリングにする(`mode` の条件では型が絞り込まれず、hidden でも子要素は render されるため)
- フォームを実装するときは `agents/react-form.md` を読む(React Hook Form の規約)

## TypeScript Guidelines

- Node.jsで実行する場合は `strip-types` を利用する(ts-node 系 loader library の import 禁止は lint で機械化済み。agents/lint-rules.md 参照)
- 最新のバージョンに従った書き方をする
- 推論できる型は推論を優先して採用し、再定義を禁じる
- 可能な場合は必ず `as const` を記述する
- 新しく型を手書きする前に `agents/type-inference.md` を読む(生成スキーマ・`ComponentProps`・Drizzle の table 定義から導出できないか確認する)

## Testing Guidelines

- `*.test.ts` やテスト補助ファイル(`test/` 配下の setup 等)を新規作成・編集するときは `agents/testing-guidelines.md` を読む(vitest ではなく vite-plus/test から import する理由、並列実行時の seed 設計、`describe` 禁止)

## Drizzle Guidelines

- `packages/shared/src/tables.ts` を編集するとき、または DB アクセスを行う関数を追加/変更するときは `agents/drizzle-guidelines.md` を読む(`onDelete` の使い分け、enum 化の基準、transaction の受け渡し、migration の作り方)

## API Contract Guidelines

- api の handler / validator を書くときは `agents/api-contract.md` を読む(ルーティング型安全化の3点セット、バリデーション失敗時は `throw createHttpException` に統一する理由、400 レスポンス変更は公開契約変更であること)

## API 通信パターン

- GET は Server Actions(`Result` 型を返す)、POST/PUT/DELETE は `/proxy/api/` 経由のクライアントサイド関数を使う。`useActionState` / `<form action>` は使わない
- エラー表示は client の `extractErrorMessage(body)` を単一入口とし、レスポンス形状(`body.detail` 等)を直接参照しない

### client

- lint
  - npm run lint -w client
- typecheck
  - npm run tsc -w client
  - 型のチェックはbuildよりtypecheckを優先
- build
  1. npm run build -w shared
  2. npm run build -w client
- 各ページにのみ関連するコンポーネントはページ直下の_componentsディレクトリに配置する
- 共通で利用されるコンポーネントはsrc/app/_components以下に配置する

### api

- lint
  - npm run lint -w api
- build
  1. npm run build -w shared
  2. npm run build -w api
- bodyはvalidatorとzodで必ずバリデーションを行う
- ループ処理の内部でINSERT/UPDATE/DELETEを繰り返し実行することを禁じる
  - bulk insert/update/deleteを優先して利用する
- HTTP に依存しないドメインロジックは `src/features/<domain>/` に動詞単位のファイル(`validate.ts`/`save.ts` 等)で切り出しテストを隣接させる。handler はリクエスト/レスポンス変換と features/ の呼び出しに徹する

### shared

- lint
  - npm run lint -w shared
- build
  - npm run build -w shared
- migration の作成(`src/tables.ts` を変更したとき)
  - npm run db-generate -w shared -- --name <name>
- migration local
  - npm run db-migrate -w shared

### task

- lint
  - npm run lint -w task
- build
  1. npm run build -w shared
  2. npm run build -w task
- タスクを追加する場合は `src/tasks/<task>/index.ts` に実装を置き、`src/index.ts` の switch から `await import()` で遅延読み込みする。directory 構成・command と directory の対応・遅延 import は `task structure consistency`(static-analysis)で検査する。遅延読み込みの rationale: あるタスクの実行に他タスク用の env を要求しないようにするため
- task 内部の `index`(統合)/`db`(永続化)/`lib`(純粋関数)/通知 への分解と、タスク別 config を部品ローダーを合成する `loadXxxConfig()` で組み立てる判断は人間判断として残す

## Static Analysis Guidelines

- 静的解析(actionlint / zizmor / knip / shellcheck / hadolint / gitleaks)を追加・変更するとき、抑制の追加や error 化を行うときは `agents/static-analysis.md` を読む(warn/error フェーズの定義、バージョン pin、suppression 規則)
