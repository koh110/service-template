import { assertLocalOnly } from '../local-only'
import type { AuthProvider, SessionClaims } from './types'

function assertUsable() {
  assertLocalOnly(
    'localAuthProvider',
    'Replace authProvider in _lib/auth/index.ts with a real implementation before deploying.'
  )
}

function encodeToken(claims: SessionClaims): string {
  return Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url')
}

function decodeToken(token: string): SessionClaims {
  let claims: unknown
  try {
    claims = JSON.parse(Buffer.from(token, 'base64url').toString('utf-8'))
  } catch {
    throw new Error('malformed token')
  }
  if (
    typeof claims !== 'object' ||
    claims === null ||
    !('sub' in claims) ||
    !('exp' in claims) ||
    typeof claims.sub !== 'string' ||
    typeof claims.exp !== 'number'
  ) {
    throw new Error('malformed token')
  }
  if (claims.exp < Date.now()) {
    throw new Error('token expired')
  }
  return { sub: claims.sub, exp: claims.exp }
}

// 署名検証を一切行わない自己完結トークンのスタブで、APP_ENV が local/test
// 以外では使えない(assertUsable が throw する。policy/local-only.json に登録)。実プロバイダ(Firebase Admin 等)に
// 差し替える場合は、この3メソッドを実際の検証・cookie発行ロジックに置き換える。
export const localAuthProvider: AuthProvider = {
  async verifyIdToken(idToken) {
    assertUsable()
    // ログインフォームに入力された文字列をそのまま識別子として扱う
    // (実プロバイダでは署名検証を行う)
    if (idToken.length === 0) {
      throw new Error('idToken is required')
    }
    return { sub: idToken, exp: Date.now() }
  },
  async createSessionCookie(claims, { expiresInMs }) {
    assertUsable()
    return encodeToken({ sub: claims.sub, exp: Date.now() + expiresInMs })
  },
  async verifySessionCookie(sessionCookie) {
    assertUsable()
    return decodeToken(sessionCookie)
  }
}
