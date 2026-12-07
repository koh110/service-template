# React Form ガイドライン

フォームを実装するとき(React Hook Form を導入する場合)に参照する。

- [FORM-001] 各フィールドは `register` を直接バインドする(`watch` + `setValue` による手動ハンドリングを禁じる)
- [FORM-002] 初期値は `useState` 等で持たず `defaultValue` を使う
- checkbox の配列は `string[]` として扱う
- [FORM-003] フォーム全体のリセットは `reset()` の手動呼び出しではなく、`key` を更新してコンポーネントごと再マウントする方式を優先する

## 機械的な強制(issue #33、PR #115)

上記のうち高精度に判定できるものは client の lint rule で強制する(詳細は `agents/lint-rules.md`)。

- `coding-style/no-rhf-manual-sync`(error): 同じ field 名 literal への `watch` + `setValue` 併用を検出
- `coding-style/no-form-state-duplication`(warn): `useForm` を使う file の primitive 初期値付き `useState` を warn
- `coding-style/no-manual-form-reset`(warn): `useForm` 由来の `reset()` 引数なし呼び出しを warn

checkbox collection を `string[]` として扱う型契約は型情報が必要なため lint 化していない(意味解析が必要な残り項目として issue #33 に残す)。
