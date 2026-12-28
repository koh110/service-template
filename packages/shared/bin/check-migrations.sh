#!/bin/bash

set -euo pipefail

# src/tables.ts の変更に対応する migration が揃っているかを検査する。
# drizzle-kit には差分の有無だけを返す command が無いため、migration の複製に対して generate を
# 実行し、差分なしと報告されなければ失敗にする(generate 自体が失敗した場合も含む)。

# 並行する branch で作られた migration の衝突を検出する
drizzle-kit check

# --out は package からの相対 path でないと読み込みに失敗する。残っても git に載らない dist に置く
mkdir -p dist
work="$(mktemp -d dist/check-migrations.XXXXXX)"
trap 'rm -rf "$work"' EXIT
cp -R drizzle/. "$work"

# 列名の変更などで対話を求められた場合に止まらないよう、stdin を閉じる
output="$(drizzle-kit generate --dialect postgresql --schema ./src/tables.ts --out "$work" --name missing </dev/null 2>&1)" || true
if grep -q 'No schema changes' <<<"$output"; then
  echo 'src/tables.ts と migration は一致しています'
  exit 0
fi

echo "$output"
cat "$work"/*_missing.sql 2>/dev/null || true
echo 'src/tables.ts の変更に対応する migration がありません。npm run db-generate -w shared で作成してください' >&2
exit 1
