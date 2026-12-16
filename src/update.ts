import { create } from 'zustand'
import { desktop, ios, mobile, native } from './adapters/platform'
import { checkUpdate, downloadUpdate, installUpdate, openLink, type UpdateInfo } from './adapters/update'
import { message } from './core/source-engine/types'
import { notify, usePlayer } from './store'

type Phase = 'idle' | 'downloading' | 'installing'
type UpdateState = {
  open: boolean
  checking: boolean
  phase: Phase
  info?: UpdateInfo
  error?: string
  received: number
  total: number
}
export const useUpdate = create<UpdateState>(() => ({
  open: false,
  checking: false,
  phase: 'idle',
  received: 0,
  total: 0,
}))
const update = useUpdate.setState
export const closeUpdate = () => {
  if (useUpdate.getState().phase === 'idle') update({ open: false, error: undefined })
}

// Called once at startup and again from the settings button. A newer release
// opens the prompt; a manual check reports the result in a toast.
export async function checkForUpdate(manual = false) {
  if (!native) {
    if (manual) notify('在线更新需要在客户端中检查')
    return
  }
  if (manual) {
    if (useUpdate.getState().checking) return
    update({ checking: true })
  }
  try {
    const info = await checkUpdate()
    if (!info.available || !info.asset) {
      if (manual)
        notify(
          info.available ? info.message || '新版本暂未提供安装包' : '当前已是最新版本 ' + info.current,
        )
      return
    }
    update({
      open: true,
      phase: 'idle',
      info,
      error: undefined,
      received: 0,
      total: info.asset.size,
    })
    if (mobile && !ios && usePlayer.getState().autoUpdate) void applyUpdate()
  } catch (error) {
    if (manual) notify('检查更新失败 · ' + message(error))
    else console.warn('检查更新失败', error)
  } finally {
    if (manual) update({ checking: false })
  }
}

export async function applyUpdate() {
  const { info, phase } = useUpdate.getState()
  if (!info || phase !== 'idle') return
  if (ios) {
    try {
      await openLink(info.url)
    } catch (error) {
      update({ error: message(error) })
    }
    return
  }
  update({ phase: 'downloading', error: undefined, received: 0 })
  try {
    const done = await downloadUpdate((progress) => {
      update({ received: progress.received, total: progress.total ?? useUpdate.getState().total })
    })
    update({ phase: 'installing', received: done.bytes, total: done.bytes })
    await installUpdate()
    if (!desktop) update({ phase: 'idle', open: false, error: undefined })
  } catch (error) {
    update({ phase: 'idle', error: message(error) })
  }
}
