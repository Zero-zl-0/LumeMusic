import { log } from './core/diagnostics'
import { create } from 'zustand'
import { desktop, ios, mobile, native } from './adapters/platform'
import { checkUpdate, downloadUpdate, installUpdate, type UpdateInfo } from './adapters/update'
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

// A manual check takes precedence over a slower startup request.
let latestCheck = 0
export async function checkForUpdate(manual = false) {
  if (!native) {
    if (manual) notify('在线更新需要在客户端中检查')
    return
  }
  const { phase, open, checking } = useUpdate.getState()
  if (phase !== 'idle' || checking || (open && !manual)) return
  const request = ++latestCheck
  if (manual) update({ checking: true })
  try {
    const info = await checkUpdate(usePlayer.getState().updateSource)
    if (request !== latestCheck) return
    log('info', 'update', info.available ? '发现新版本' : '已是最新版本')
    if (!manual && (!info.available || !info.asset)) return
    update({
      open: true,
      phase: 'idle',
      info,
      error: undefined,
      received: 0,
      total: info.asset?.size ?? 0,
    })
    if (!manual && mobile && !ios && usePlayer.getState().autoUpdate) void applyUpdate()
  } catch (error) {
    if (request !== latestCheck) return
    log('warn', 'update', '检查更新失败', {}, error)
    if (manual) notify('检查更新失败 · ' + message(error))
  } finally {
    if (manual) update({ checking: false })
  }
}

export async function applyUpdate() {
  const { info, phase } = useUpdate.getState()
  if (!info?.available || !info.asset || phase !== 'idle') return
  log('info', 'update', '开始下载更新')
  update({ phase: 'downloading', error: undefined, received: 0 })
  try {
    const source = usePlayer.getState().updateSource
    const done = await downloadUpdate(source, (progress) => {
      update({ received: progress.received, total: progress.total ?? useUpdate.getState().total })
    })
    update({ phase: 'installing', received: done.bytes, total: done.bytes })
    log('info', 'update', '更新包已下载，交给系统处理')
    const saved = await installUpdate()
    if (!desktop) {
      update({ phase: 'idle', open: false, error: undefined })
      if (saved) notify(ios ? 'IPA 已保存到 ' + saved + '，请签名后安装' : saved)
    }
  } catch (error) {
    log('error', 'update', '应用更新失败', {}, error)
    update({ phase: 'idle', error: message(error) })
  }
}
