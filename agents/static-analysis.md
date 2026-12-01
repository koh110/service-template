# 静的解析の運用方針

issue #39(Policy as Code への移行)の部分実装として、静的解析ツールを導入する(warn フェーズ)。

## 対象ツールと現状(2026-12 実測)

| ツール | 用途 | job |
|---|---|---|
| actionlint | GitHub Actions workflow の validate(shell は shellcheck 連携) | `static-analysis.yml` |
| zizmor | workflow の security audit | 同上 |
| knip | 未使用 file/export/dependency の検出(monorepo workspaces) | 同上 |
| shellcheck | repository 内の `.sh` | 同上 |
| hadolint | 各 package の Dockerfile | 同上 |
| gitleaks | credential リーク検出(sample 混入防止) | 同上 |

## warn フェーズの定義

- 全 job は `continue-on-error: true`。検出は CI ログへ出るが merge を止めない
- error フェーズへの転換はツール単位で別 PR ごとに行い、`continue-on-error` を削除する変更には owner の承認が要る
- 本 PR で suppression していない検出(warn backlog)は以下。fix は follow-up PR の判断:
  - knip: unused exports 10 件(api re-export、client/shared の glue 等)、unused files 4 件(client glue)、unused deps 3 件(`@radix-ui/react-icons`、`@prisma/adapter-pg`、`@prisma/client`)
  - knip 6.48 の tool 制約で抑制できない既知検出(実挙動は正常): `packages/api/test/setup.ts`/`globalSetup.ts` の unused+unresolved(vitest plugin が setupFiles を repo root 相対で解決するため)、`./+types/*` unresolved(react-router typed routes の仮想モジュール)。knip への issue 化と上位バージョンでの再検証を候補とする
  - hadolint: DL3059(consecutive RUN)×3、DL3066(non-numeric user-id)×4(info)
  - zizmor: artipacked 14 件(actions/checkout の `persist-credentials: false` 未指定。auto-fix 対象)、excessive-permissions 10 件(package workflow の `contents: write`)

## バージョン固定の規則

- GH Actions は既存 culture に従い commit SHA + コメントで pin する
- 外部ツール(docker image / pip / npx)も version を固定する
- 新規導入時は `.npmrc` の `min-release-age` 制約に従い、リリース日を確認してから選ぶ(実測: knip 6.49.0 は publish 後 7 日未満で採用不可 → 6.48.0)
- knip 6.48 の config 仕様(実測): `include`/`exclude` は file ではなく issue type の指定。issue 抑制は `ignoreIssues` を「file pattern: [issueType]」形で書く。`ignoreExports` は存在しない。workspace 単位で認容される key は `entry`/`paths`/`ignore*` 等に限られ `include` は不可

## suppression の規則

- 抑制は knip.jsonc に集約し、エントリごとに理由コメントを必須とする(フレームワーク/ランタイム由来の誤検知のみ)
- 実欠陥(未使用 export・未使用 dependency)の抑制は禁止。fix か backlog への登録で扱う
- gitleaks の allowlist は `.gitleaks.toml` へ理由コメント付きでのみ追加する

## local 実行コマンド(CI と同じ)

```sh
npx knip@6.48.0
docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12
docker run --rm -v "$PWD:/src:ro" --workdir /src koalaman/shellcheck:v0.11.0 $(git ls-files '*.sh')
docker run --rm -v "$PWD:/src:ro" --workdir /src hadolint/hadolint:v2.15.1-alpine hadolint $(git ls-files '*Dockerfile*')
docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 detect --source /repo --no-banner
python3 -m venv .venv-zizmor && .venv-zizmor/bin/pip install zizmor==1.33.1 && .venv-zizmor/bin/zizmor .github/workflows
```
