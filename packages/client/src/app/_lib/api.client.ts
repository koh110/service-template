import type * as schema from 'shared/src/schema'
import { client as serverClient, type HttpMethod } from './api'

// server 側(Server Actions)は `api.ts` の client() をそのまま使い、
// GET はそちらで完結させる。POST/PUT/DELETE 等の変更系はブラウザから
// `/proxy/api/...` (同一オリジンの Next.js route handler) を直接叩く
// クライアントサイド関数として実装し、こちらの薄いラッパを使う
// (AGENTS.md の API 通信パターン参照)。
//
// 実利用例: `_components/RenameUserSample.tsx` (PUT /proxy/api/user/{id})
// 動作テスト: 同ディレクトリの `api.client.test.ts` (fetch をモックして
// 叩かれる URL / method / credentials を保証する)
export type { APIResult } from './api'
export { extractErrorMessage, fetcher } from './api'

// ブラウザ側の options。schema の parameters から Authorization を除いた
// 部分型として受け取る。/proxy/api/ ゲートウェイが httpOnly の session cookie
// から upstream の Authorization を補完するため、ブラウザ側がこの header を
// 渡してはいけない。同じパターンは packages/spa/app/lib/api.client.ts にもある
type RequiredKeys<T> = {
  [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K
}[keyof T]

type BrowserHeader<H> = Omit<H, 'Authorization'> & {
  Authorization?: never
}

type BrowserHeaderField<P> = P extends { header: infer H }
  ? [RequiredKeys<Omit<H, 'Authorization'>>] extends [never]
    ? { header?: BrowserHeader<H> }
    : { header: BrowserHeader<H> }
  : P extends { header?: infer H }
    ? { header?: BrowserHeader<NonNullable<H>> }
    : Record<never, never>

type BrowserParameters<P> = Omit<P, 'header'> & BrowserHeaderField<P>

type BrowserParameterField<P> = [RequiredKeys<BrowserParameters<P>>] extends [never]
  ? { parameters?: BrowserParameters<P> }
  : { parameters: BrowserParameters<P> }

type BrowserOptions<
  T extends keyof schema.paths,
  K extends HttpMethod,
  BaseOptions = Parameters<typeof serverClient<T, K>>[1]
> = BaseOptions extends { parameters: infer P }
  ? Omit<BaseOptions, 'parameters'> & BrowserParameterField<P>
  : BaseOptions

export function client<T extends keyof schema.paths, K extends HttpMethod>(
  url: Parameters<typeof serverClient<T, K>>[0],
  options: BrowserOptions<T, K>,
  init?: Parameters<typeof serverClient<T, K>>[2]
) {
  // BrowserOptions は serverClient の options から Authorization を除いた部分型だが、
  // generic な conditional type のままでは tsc が代入可能性を証明できない
  // oxlint-disable-next-line typescript/consistent-type-assertions
  return serverClient<T, K>(url, options as Parameters<typeof serverClient<T, K>>[1], {
    ...init,
    credentials: 'include'
  })
}
