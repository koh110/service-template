import { PersonIcon } from '@radix-ui/react-icons'
import { RenameUserSample } from '../_components/RenameUserSample'
import { ButtonLink } from '../_components/ui/index'
import { logger } from '../_lib/logger'
import { getRoute } from '../_lib/route'
import { fetchUserList } from './actions'

export default async function Page() {
  const user = await fetchUserList()
  logger.debug({ label: 'Top', body: 'render', meta: { ok: user.ok } })
  const demoUser = user.ok ? user.body.user[0] : undefined

  return (
    <div className="grid grid-rows-[20px_1fr_20px] items-center justify-items-center min-h-screen gap-16">
      {/* @radix-ui/react-icons と ButtonLink の使用サンプル */}
      <main className="flex items-center gap-2 p-4">
        <PersonIcon width={18} height={18} />
        <span>top ({user.ok ? user.body.count : 'error'})</span>
        <ButtonLink href={getRoute({ type: 'login' }).path}>ButtonLink sample</ButtonLink>
      </main>
      {/* ブラウザ側 mutation(api.client 経由の /proxy/api/ PUT)の使用サンプル */}
      {demoUser ? <RenameUserSample id={demoUser.id} initialName={demoUser.name} /> : null}
    </div>
  )
}
