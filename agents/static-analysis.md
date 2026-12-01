# 静的解析の運用規則

このファイルは AGENTS.md から参照される規則のみを置く。解消経過・検出履歴・PR 固有の一覧は tracking issue (#86) のコメントへ記録し、ここには書かない。

## 対象ツール（job: `static-analysis.yml`）

| ツール | 用途 |
|---|---|
| actionlint | GitHub Actions workflow の validate(shell は shellcheck 連携) |
| zizmor | workflow の security audit |
| knip | 未使用 file/export/dependency の検出(monorepo workspaces) |
| shellcheck | repository 内の `.sh` |
| hadolint | 各 package の Dockerfile |
| gitleaks | credential リーク検出(sample 混入防止) |

## warn / error フェーズ

- 新規導入ツールは warn フェーズ(`continue-on-error: true`)で開始する。検出は CI ログへ出るが merge を止めない
- error フェーズへの転換はツール単位で別 PR ごとに行い、`continue-on-error` を削除する変更には owner の承認が要る
- 未抑制の検出は tracking issue (#86) の backlog へ登録して扱い、本ファイルに一覧を残さない

## バージョン固定

- GH Actions は既存 culture に従い commit SHA + コメントで pin する
- 外部ツール(docker image / pip / npx)も version を固定する
- 新規導入時は `.npmrc` の `min-release-age` 制約に従い、リリース日を確認してから選ぶ
- 規則として引用するツール挙動は pin 済みバージョンで実測してから書く。knip 6.48 の config 仕様(実測): `include`/`exclude` は file ではなく issue type の指定。issue 抑制は `ignoreIssues` を「file pattern: [issueType]」形で書く。`ignoreExports` は存在しない。workspace 単位で認容される key は `entry`/`paths`/`ignore*` 等に限られ `include` は不可

## suppression

- 抑制は knip.jsonc に集約し、エントリごとに理由コメントを必須とする(フレームワーク/ランタイム由来の誤検知のみ認容)
- 実欠陥(未使用 export・未使用 dependency)の抑制は禁止。fix か backlog への登録で扱う
- 実行時要求への `ignoreDependencies`(例: generated client に対する `@prisma/client`)は理由コメント付きでのみ認容する
- gitleaks の allowlist は `.gitleaks.toml` へ理由コメント付きでのみ追加する

## config・編集時の実測前提

- knip の entry 自動検出は exports map が dist を指す場合 build 成果物の存在が前提。CI の knip job は build 前に走るため、src を指す明示 `entry` を維持する(dist 有り local では redundant pattern hint が出るが exit 0 を許容)
- zizmor の CI scan scope は `.github/workflows` のみ。`.github` 配下の他ファイルを検出対象にするなら job 引数で明示する
- knip 6.48 で抑制できない既知検出(vitest `setupFiles` の repo root 相対解決、typed routes の仮想モジュール。実挙動は正常)は config workaround を避け、backlog へ登録してツール更新後に再検証する

## local 実行コマンド(CI と同じ)

```sh
npx knip@6.48.0
docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12
docker run --rm -v "$PWD:/src:ro" --workdir /src koalaman/shellcheck:v0.11.0 $(git ls-files '*.sh')
docker run --rm -v "$PWD:/src:ro" --workdir /src hadolint/hadolint:v2.15.1-alpine hadolint $(git ls-files '*Dockerfile*')
docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 detect --source /repo --no-banner
python3 -m venv .venv-zizmor && .venv-zizmor/bin/pip install zizmor==1.33.1 && .venv-zizmor/bin/zizmor .github/workflows
```
