import { NEXT_PUBLIC_ENV } from '../../constants'

// local/test 専用 implementation の fail-closed 判定(issue #46)。
// policy/local-only.json に登録した implementation は個別に APP_ENV を判定せず、この helper を呼ぶ。
// APP_ENV が未設定(production デプロイでの設定漏れ含む)・unknown の場合も含めて、
// local/test 以外はすべて拒否する。「production 以外なら許可」という判定にすると
// APP_ENV 未設定時にスタブが有効なままになる。
export function assertLocalOnly(name: string, replacement: string) {
  if (!NEXT_PUBLIC_ENV.local && !NEXT_PUBLIC_ENV.test) {
    throw new Error(`${name} is only usable when APP_ENV is "local" or "test". ${replacement}`)
  }
}
