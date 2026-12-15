import { invoke } from '@tauri-apps/api/core'
import { desktop } from './platform'
import { names, type Platform } from '../core/source-engine/types'
export function openPlatform(platform: Platform, song?: string) {
  if (!desktop) return Promise.reject(new Error('请在 Windows 客户端内打开官方网页'))
  return invoke<void>('open_platform', { platform, song })
}
export function platformLists(platform: Platform) {
  return invoke<string[] | null>('platform_lists', { platform })
}
export function platformLogin(platform: Platform) {
  return invoke<boolean>('platform_login', { platform })
}
export async function saveText(title: string, platform: Platform, text: string) {
  const filename = title + '-' + names[platform]
  const content = '\ufeff' + text + '\r\n'
  if (desktop) return invoke<string>('save_export', { filename, content })
  const a = document.createElement('a')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  a.href = url
  a.download = filename + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  return '已发起浏览器下载'
}
