'use client'

import { useState } from 'react'
import { client, extractErrorMessage, fetcher, type APIResult } from '../_lib/api.client'
import { Button } from './ui/index'

// ブラウザからの mutation (PUT) のサンプル。
// url には同一オリジンの `/proxy/api/...` を渡し、options の path/method で
// 実 API と schema 型の契約に縛られる(proxy 自体は proxy/api/[...path]/route.ts)。
// Server Actions での GET (`api.ts` 直接利用) との使い分けは api.client.ts の
// コメントと AGENTS.md の API 通信パターンを参照。
type RenameUserResponse = APIResult<typeof client<'/api/user/{id}', 'put'>, 200>

const renameUser = fetcher(async (id: number, name: string): Promise<RenameUserResponse> => {
  const res = await client(`/proxy/api/user/${id}`, {
    path: '/api/user/{id}',
    method: 'put',
    parameters: {
      path: { id }
    },
    requestBody: { name }
  })
  if (res.status === 200) {
    return { ok: true, ...res }
  }
  return { ok: false, ...res }
})

export function RenameUserSample({ id, initialName }: { id: number; initialName: string }) {
  const [name, setName] = useState(initialName)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit() {
    setBusy(true)
    const result = await renameUser(id, name)
    setBusy(false)
    if (!result.ok) {
      // 表示用のエラーメッセージ化は extractErrorMessage の単一入口を経由する
      setFeedback(extractErrorMessage(result.body))
      return
    }
    setFeedback(result.body.message)
  }

  return (
    <div className="flex items-center gap-2">
      <input
        aria-label="user name"
        className="border px-2 py-1"
        value={name}
        onChange={(e) => {
          setName(e.target.value)
        }}
      />
      <Button disabled={busy} onClick={onSubmit} type="button">
        rename
      </Button>
      {feedback ? <span role="status">{feedback}</span> : null}
    </div>
  )
}
