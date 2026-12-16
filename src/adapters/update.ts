import { Channel, invoke } from '@tauri-apps/api/core'
import { native } from './platform'

export type UpdateSource = 'github' | 'mirror'
export const updateSources: [UpdateSource, string][] = [
  ['github', 'GitHub 官方'],
  ['mirror', 'GitHub 镜像'],
]
export const updateSourceHint =
  '「GitHub 镜像」通过第三方 GitHub 加速服务（gh-proxy.com、gh-proxy.org 等）检查和下载更新，无法连接时自动回退到 GitHub 官方源。'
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

export async function checkUpdate(source: UpdateSource = 'github') {
  if (!native) throw new Error('在线更新需要在 LumeMusic 客户端中检查')
  return invoke<UpdateInfo>('update_check', { source })
}

export async function downloadUpdate(
  source: UpdateSource,
  report: (progress: UpdateProgress) => void,
) {
  const progress = new Channel<UpdateProgress>()
  progress.onmessage = report
  return invoke<UpdatePackage>('update_download', { source, progress })
}

export async function installUpdate() {
  if (!native) throw new Error('在线更新需要在 LumeMusic 客户端中安装')
  return invoke<string>('update_install')
}

export async function openLink(url: string) {
  if (!native) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  await invoke('open_link', { url })
}
