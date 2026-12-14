import { Channel, invoke } from '@tauri-apps/api/core'
import { native } from './platform'

export type UpdateAsset = { name: string; size: number }
export type UpdateInfo = {
  current: string
  latest: string
  available: boolean
  notes: string
  url: string
  publishedAt: string
  asset: UpdateAsset | null
  message: string
}
export type UpdateProgress = { received: number; total: number | null }
export type UpdatePackage = { version: string; name: string; bytes: number }

export async function checkUpdate() {
  if (!native) throw new Error('在线更新需要在 LumeMusic 客户端中检查')
  return invoke<UpdateInfo>('update_check')
}

export async function downloadUpdate(report: (progress: UpdateProgress) => void) {
  const progress = new Channel<UpdateProgress>()
  progress.onmessage = report
  return invoke<UpdatePackage>('update_download', { progress })
}

export async function installUpdate() {
  if (!native) throw new Error('在线更新需要在 LumeMusic 客户端中安装')
  await invoke('update_install')
}

export async function openLink(url: string) {
  if (!native) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  await invoke('open_link', { url })
}
