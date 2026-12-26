import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkLocalOnly } from './check-local-only.ts'

function fixture(name: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), `local-only-${name}-`))
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content)
  }
  return root
}

const guard = `import { ENV } from '../config.js'
export function assertLocalOnly(name: string, replacement: string) {
  if (!ENV.local && !ENV.test) {
    throw new Error(\`\${name} is only usable when APP_ENV is "local" or "test". \${replacement}\`)
  }
}
`

const implementation = `import { assertLocalOnly } from '../local-only.js'
// APP_ENV が local/test 以外では使えない
export const localTokenVerifier = {
  async verify(token: string) {
    assertLocalOnly('localTokenVerifier', 'Replace before deploying.')
    return token
  }
}
`

const contractTest = `import { localTokenVerifier } from './local-verifier.js'
for (const appEnv of ['local', 'test']) {}
for (const appEnv of ['production', undefined, 'unknown']) {}
`

const compliantFiles = {
  'packages/api/src/lib/local-only.ts': guard,
  'packages/api/src/lib/auth/local-verifier.ts': implementation,
  'packages/api/src/lib/auth/local-verifier.env.test.ts': contractTest,
  // security に関わらない production 判定(logger の表示切替)は対象外
  'packages/api/src/lib/logger/index.ts': 'if (!ENV.production) {\n  pretty()\n}\n'
}

test('台帳なしで実装・guard・隣接する contract test を検出する', () => {
  const result = checkLocalOnly(fixture('compliant', compliantFiles))
  assert.deepEqual(result.findings, [])
  assert.equal(result.exitCode, 0)
  assert.deepEqual(result.implementations, [
    {
      name: 'localTokenVerifier',
      file: 'packages/api/src/lib/auth/local-verifier.ts',
      contractTest: 'packages/api/src/lib/auth/local-verifier.env.test.ts'
    }
  ])
})

test('local-only implementation が無い repository には登録を要求しない', () => {
  assert.deepEqual(checkLocalOnly(fixture('empty', {})), {
    findings: [],
    implementations: [],
    exitCode: 0
  })
})

test('命名で検出した implementation が個別に APP_ENV を判定し guard を呼ばない場合を検出する', () => {
  const result = checkLocalOnly(
    fixture('own-decision', {
      ...compliantFiles,
      'packages/api/src/lib/auth/local-verifier.ts': `import { ENV } from '../../config.js'
export const localTokenVerifier = {
  async verify(token: string) {
    if (ENV.production) throw new Error('no')
    return token
  }
}
`
    })
  )
  assert.deepEqual(
    result.findings.map((finding) => {
      return finding.message
    }),
    [
      'localTokenVerifier が assertLocalOnly で APP_ENV を判定していない',
      'localTokenVerifier が APP_ENV を個別に判定している: 判定は assertLocalOnly に集約する'
    ]
  )
})

test('定義から検出した guard と implementation の「production 以外なら許可」判定を検出する', () => {
  const result = checkLocalOnly(
    fixture('fail-open', {
      ...compliantFiles,
      'packages/api/src/lib/local-only.ts': `import { ENV } from '../config.js'
export function assertLocalOnly(name: string) {
  if (ENV.production) throw new Error(name)
}
`,
      'packages/api/src/lib/auth/local-verifier.ts': `${implementation}const allowed = process.env.APP_ENV !== 'production'\n`
    })
  )
  const messages = result.findings.map((finding) => {
    return `${finding.file}: ${finding.message}`
  })
  assert.ok(
    messages.includes(
      'packages/api/src/lib/local-only.ts: guard は APP_ENV の local / test を allow-list で判定する'
    )
  )
  assert.ok(
    messages.some((message) => {
      return message.startsWith(
        'packages/api/src/lib/auth/local-verifier.ts: 「production 以外なら許可」'
      )
    })
  )
})

test('contract test が無い・matrix が欠けている場合を検出する', () => {
  const { 'packages/api/src/lib/auth/local-verifier.env.test.ts': _omitted, ...withoutContract } =
    compliantFiles
  const missing = checkLocalOnly(fixture('no-contract', withoutContract))
  assert.deepEqual(missing.findings, [
    {
      file: 'packages/api/src/lib/auth/local-verifier.env.test.ts',
      message: 'localTokenVerifier の environment matrix contract test が見つからない'
    }
  ])

  const partial = checkLocalOnly(
    fixture('partial-matrix', {
      ...compliantFiles,
      'packages/api/src/lib/auth/local-verifier.env.test.ts': `import { localTokenVerifier } from './local-verifier.js'
for (const appEnv of ['local', 'test', 'production']) {}
`
    })
  )
  assert.deepEqual(
    partial.findings.map((finding) => {
      return finding.message
    }),
    [
      'contract test の environment matrix に APP_ENV 未設定 がない',
      'contract test の environment matrix に unknown APP_ENV がない'
    ]
  )
})

test('追加した implementation も登録なしで検査し test file は対象外にする', () => {
  const result = checkLocalOnly(
    fixture('additional', {
      ...compliantFiles,
      'packages/api/src/lib/mail/mock-mailer.ts': `import { assertLocalOnly } from '../local-only.js'
export const mockMailer = {
  send() {
    assertLocalOnly('mockMailer', 'Replace before deploying.')
  }
}
`,
      'packages/api/src/lib/mail/mock-mailer.env.test.ts': contractTest.replaceAll(
        'localTokenVerifier',
        'mockMailer'
      ),
      'packages/client/src/app/_lib/payment.ts': 'export function fakePaymentProvider() {}\n',
      // test file は走査しない
      'packages/client/src/app/_lib/payment.test.ts': 'export const fakeUser = {}\n'
    })
  )
  assert.deepEqual(
    result.findings.map((finding) => {
      return `${finding.file}: ${finding.message}`
    }),
    [
      'packages/client/src/app/_lib/payment.ts: fakePaymentProvider が assertLocalOnly で APP_ENV を判定していない',
      'packages/client/src/app/_lib/payment.env.test.ts: fakePaymentProvider の environment matrix contract test が見つからない'
    ]
  )
  assert.deepEqual(
    result.implementations.map((entry) => {
      return entry.name
    }),
    ['localTokenVerifier', 'mockMailer', 'fakePaymentProvider']
  )
})

test('app 配下の implementation もコードから一覧に追加する', () => {
  const result = checkLocalOnly(
    fixture('app-source', {
      ...compliantFiles,
      'packages/spa/app/lib/mock-mailer.ts': implementation.replaceAll(
        'localTokenVerifier',
        'mockMailer'
      ),
      'packages/spa/app/lib/mock-mailer.env.test.ts': contractTest.replaceAll(
        'localTokenVerifier',
        'mockMailer'
      )
    })
  )
  assert.deepEqual(result.findings, [])
  assert.ok(
    result.implementations.some((entry) => {
      return entry.name === 'mockMailer' && entry.file === 'packages/spa/app/lib/mock-mailer.ts'
    })
  )
})

test('命名に一致しなくても guard 呼び出しがあれば検査する', () => {
  const result = checkLocalOnly(
    fixture('guard-caller', {
      'packages/api/src/lib/local-only.ts': guard,
      'packages/api/src/lib/mail/sender.ts': implementation.replaceAll(
        'localTokenVerifier',
        'createMailSender'
      ),
      'packages/api/src/lib/mail/sender.env.test.ts': contractTest.replaceAll(
        'localTokenVerifier',
        'createMailSender'
      )
    })
  )
  assert.deepEqual(result.findings, [])
  assert.deepEqual(result.implementations, [
    {
      name: 'createMailSender',
      file: 'packages/api/src/lib/mail/sender.ts',
      contractTest: 'packages/api/src/lib/mail/sender.env.test.ts'
    }
  ])
})
