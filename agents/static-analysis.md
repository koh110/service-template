# 静的解析の運用規則

このファイルは AGENTS.md から参照される規則のみを置く。解消経過・検出履歴・PR 固有の一覧はコメントへ記録し、ここには記述しない。

## 対象ツール（job: `static-analysis.yml`）

| ツール                                                                                          | 用途                                                                                                                        |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| actionlint                                                                                      | GitHub Actions workflow の validate(shell は shellcheck 連携)                                                               |
| zizmor                                                                                          | workflow の security audit                                                                                                  |
| knip                                                                                            | 未使用 file/export/dependency の検出(monorepo workspaces)                                                                   |
| shellcheck                                                                                      | repository 内の `.sh`                                                                                                       |
| hadolint                                                                                        | 各 package の Dockerfile                                                                                                    |
| gitleaks                                                                                        | credential リーク検出(sample 混入防止)                                                                                      |
| toolchain checker (packages/bin, `npm run static-analysis:toolchain`)                           | toolchain version の mirror drift 検出                                                                                      |
| workspace quality checker (packages/bin, `npm run static-analysis:workspace-quality`)           | workspace の required quality script 欠落・no-op・CI coverage 欠落の検出 (policy/workspace-quality.json が required を宣言) |
| ci triggers checker (packages/bin, `npm run static-analysis:ci-triggers`)                       | package CI の `x-ci-triggers` 宣言と `paths:` filter の整合(依存 graph・repository input)                                   |
| suppression checker (packages/bin, `npm run static-analysis:suppressions`)                      | source 内 lint/type suppression の棚卸し(inventory)と、基準外 suppression の検出                                            |
| migration seed inserts checker (packages/bin, `npm run static-analysis:migration-seed-inserts`) | migration SQL の seed 用 INSERT 検出(job: `static-analysis-db.yml`)                                                         |
| destructive migrations checker (packages/bin, `npm run static-analysis:destructive-migrations`) | migration SQL の destructive 操作(DROP・type 変更・DEFAULT 無し NOT NULL 列追加・DML 等)を `requires-review` で報告(job: `static-analysis-db.yml`) |
| task structure checker (packages/bin, `npm run static-analysis:task-structure`) | task command・directory・lazy import の構造整合検査                                                          |
| docker invariants checker (packages/bin, `npm run static-analysis:docker-invariants`) | `packages/*/Dockerfile` final stage の non-root USER・NODE_ENV/APP_ENV=production・`npm ci --omit=dev`・PORT/EXPOSE 整合検査(issue #42, warn フェーズ) |
| package boundary checker (packages/bin, `npm run static-analysis:package-boundaries`) | package 間の依存方向(api / client / spa / task / bin ──→ shared のみ)、shared の公開 entrypoint・generated direct import・package root を超える relative import の検査(issue #30, warn フェーズ) |
| migration consistency (`npm run db-validate -w shared`)                                         | table 定義(`src/tables.ts`)の変更に対する migration の作り忘れの検出(job: `static-analysis-db.yml`)                         |
| seed structure checker (packages/bin, `npm run static-analysis:seed-structure`)                 | seed factory の配置・signature・satisfies・barrel re-export の構造検査(issue #32)                                           |
| local-only checker (packages/bin, `npm run static-analysis:local-only`) | ソースから検出した local/test 専用 implementation・guard・隣接する environment matrix contract test の構造検査(issue #46) |
| verify wiring checker (packages/bin, `npm run static-analysis:verify-wiring`) | `npm run verify` が lint / lint rule tests / 全 static-analysis script を実行することを検査 |

`verify wiring` は実行scriptの到達性だけを検査し、自然言語の規約文をIDや `human-only` 注釈へ分類しない。規約文の意味・適用範囲・人間判断の要否は通常のレビューで扱う。

## toolchain version の source of truth

- toolchain version の source of truth は root package.json の `engines.node` / `packageManager` の 1 箇所。
- Dockerfile / GitHub Actions setup-node / `.node-version` / `@types/node` / TypeScript major は mirror であり、source of truth と一致していなければならない。整合性検証は toolchain checker が行う。
- checker の検出は warn フェーズの backlog (#86) として扱い、version 更新方針の決定と併せて解消する。

## package CI path filter の整合(issue #36)

- 基準は各 package CI workflow の `jobs:` 直前の構造化 comment(`# x-ci-triggers: package=<pkg> deps=[...] repoInputs=[...]`)が宣言する(`deps`: package 依存 graph、`repoInputs`: repository-wide input — `package.json` / `package-lock.json` / `.npmrc` / `vite.config.ts` / `lint-rules/**` / `policy/**`)。comment なので Actions runtime / actionlint / zizmor には無視される。packages/ 直下 package は宣言必須・重複禁止、`repoInputs` は全宣言 workflow で一致必須。
- 依存規則の根拠: `shared` は `api` / `client` / `spa` / `task` から import される(依存方向は AGENTS.md の layer 規則に従う)。依存 package の変更は依存側 package の CI を必ず走らせなければならない。`repoInputs` は全 workspace の gate(npm install・lint rules・vite root config・checker policy)に影響するため各 package CI の paths に必須。
- 各 `ci-<pkg>.yml` の `push` と `pull_request` 双方に、workflow 自身(self: CI 変更で CI が走る)、`packages/<pkg>/**`、`packages/<dep>/**`、`repoInputs` の全てを含むこと。
- `bin` も他の package と同じく `ci-bin.yml` の `x-ci-triggers` 宣言で検査する(tooling workspace だが dedicated package CI を持つ)。`static-analysis.yml` の常時実行 job にも bin tests が走る。
- 検出は error gate(static-analysis の `ci triggers consistency` job が失敗し merge を止める)。宣言の不整合を検出したら、該当 workflow の宣言 comment か `paths:` を修正して解消する。

## DB migration guards (issue #31)

- migration SQL に seed 用 INSERT を書かない。`check-migration-seed-inserts` は `packages/shared/drizzle/` 配下の `.sql` を走査し、`INSERT INTO` を statement 開始 line で報告する(小文字表記も検出)
- 走査する `.sql` が 1 件も無い場合も失敗にする。migration の置き場所が変わったときに、対象 0 件のまま成功し続けるのを防ぐため
- 正当な backfill INSERT には file 内へ `-- seed-inserts-allow` comment を置き file ごと skip する。marker の使用は owner 判断
- destructive 操作(DROP TABLE / DROP COLUMN / type 変更 / DEFAULT を伴わない NOT NULL 列追加 / TRUNCATE / DELETE / UPDATE)は `check-destructive-migrations` が statement 開始 line で報告する。既存データへ影響しうるため review が必要(`requires-review`)。正当な操作には `-- destructive-migration-allow` comment を置き file ごと skip する。marker の使用は owner 判断
- table 定義と migration の一致は `npm run db-validate -w shared` を CI(`static-analysis-db.yml`)で検証する。比べるのは `drizzle/meta/` の snapshot なので、生成後に手で直した SQL の誤りは検出できない(実 DB に適用して確かめる)
- 2 job は warn フェーズ。error 転換は「warn / error フェーズ」方針に従い別 PR + owner 承認

## seed factory 構造検査(issue #32)

- 対象は `packages/<pkg>/test/seeds/` 配下。directory が無い workspace はスキップする。
- 検査規則(agents/testing-guidelines.md の seed factory 規約の機械化):
  - barrel として `index.ts` が存在し、`index.ts` は re-export だけを置く(default export・factory 定義禁止)
  - seed ファイル(`<table>.ts`)は default export を持たず、`export function` の factory を 1 つ以上持つ
  - factory の第 1 引数は `seed: Partial<typeof tables.<T>.$inferSelect>`
  - 戻り値は `satisfies Omit<typeof tables.<T>.$inferSelect, 'id'>` を持ち、`<T>` は引数と一致
  - ファイル名(`<table>`)は factory の `<T>` と一致(table 1 つにつき 1 ファイル)
  - seed ファイルが export する factory 名は `index.ts` から re-export されている
  - `test/seeds/` 以外の test 補助ファイルに factory pattern(`export function` + `satisfies Omit<typeof tables.<T>.$inferSelect, 'id'>`)が現れたら配置違反
- 検出は warn フェーズ(`seed structure (warn)` job + `|| echo` ガード)。error フェーズ化は issue #32 の解消判定と別 PR の承認で行う。

## suppression

- 抑制は knip.jsonc に集約し、エントリごとに理由コメントを必須とする(フレームワーク/ランタイム由来の誤検知のみ認容)
- 未使用 export・未使用 dependencyの抑制は禁止。fix か backlog への登録で扱う
- 実行時要求への `ignoreDependencies`(例: `.tsp` ファイルから読まれる `@typespec/*`)は理由コメント付きでのみ認容する
- gitleaks の allowlist は `.gitleaks.toml` へ理由コメント付きでのみ追加する
- knip ignore entry と gitleaks allowlist entry の理由 comment 欠落は suppression checker が検出する(entry 直前か同一行の comment を基準)
- source 内 suppression の基準は line scope(`oxlint-disable-next-line` 等)+ rule 名 + 理由。file scope の disable・rule 名欠落・`@ts-ignore`・理由なき `@ts-expect-error` は suppression checker が findings として報告する
- 生成物(`src/generated`、`tsp-output`、`.next`、`.react-router`)は生成 tool 由来の suppression があるため scan 対象外。抑制追加時は review 対象

## config・編集時の実測前提

- knip の entry 自動検出は exports map が dist を指す場合 build 成果物の存在が前提。CI の knip job は build 前に走るため、src を指す明示 `entry` を維持する(dist 有り local では redundant pattern hint が出るが exit 0 を許容)
- zizmor の CI scan scope は `.github/workflows` のみ。`.github` 配下の他ファイルを検出対象にするなら job 引数で明示する
- knip 6.48 で抑制できない既知検出(vitest `setupFiles` の repo root 相対解決、typed routes の仮想モジュール。実挙動は正常)は config workaround を避け、backlog へ登録してツール更新後に再検証する

## local 実行コマンド(CI と同じ)

```sh
npm run static-analysis:suppressions
npm run static-analysis:knip
docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12
docker run --rm -v "$PWD:/src:ro" --workdir /src koalaman/shellcheck:v0.11.0 $(git ls-files '*.sh')
docker run --rm -v "$PWD:/src:ro" --workdir /src hadolint/hadolint:v2.15.1-alpine hadolint $(git ls-files '*Dockerfile*')
docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 detect --source /repo --no-banner
python3 -m venv .venv-zizmor && .venv-zizmor/bin/pip install zizmor==1.33.1 && .venv-zizmor/bin/zizmor .github/workflows
```

## local/test 専用 implementation(issue #46)

- local/test 専用 implementation(auth stub など)は `packages/*/src/` と `packages/*/app/` の export の命名(`local*` / `mock*` / `fake*` / `stub*`)または `assertLocalOnly` の呼び出しから検出する。別の台帳へ登録せず、一覧は `npm run static-analysis:local-only` の出力で確認する
- 環境判定は各 package の guard `assertLocalOnly` に集約し、APP_ENV=local / test の allow-list だけを許可する。production・未設定・unknown・大小文字違いは拒否する。「production 以外なら許可」と書かない
- implementation は guard を呼び、個別に APP_ENV を判定しない。実装と同じ directory に、同じファイル名の `*.env.test.ts` を置き、environment matrix(local / test / production / 未設定 / unknown)を検証する
- local-only implementation の追加・移動時は、実装と隣接する matrix contract test を揃える。checker はコードから対象とテストのパスを導出するため、一覧や guard のパスを別途更新しない
- checker の検査は構造とテスト内の matrix 記載の確認までとし、実際の許可・拒否は package CI の contract test で保証する。検出は warn フェーズ(`verify:warn` の `|| echo` ガード)。error フェーズ化は別 PR + owner 承認
