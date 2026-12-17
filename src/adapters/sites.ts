import { invoke } from '@tauri-apps/api/core'
import { native } from './platform'
import { names, type Platform } from '../core/source-engine/types'
export function openPlatform(platform: Platform, song?: string) {
  if (!native) return Promise.reject(new Error('请在客户端内打开官方网页'))
  return invoke<void>('open_platform', { platform, song })
}
export function platformLists(platform: Platform) {
  return invoke<string[] | null>('platform_lists', { platform })
}
export interface Profile {
  logged: boolean
  nickname?: string
  avatar?: string
  account?: string
}
export async function platformLogin(platform: Platform, restore = false): Promise<Profile> {
  const data = await invoke<Profile>('platform_login', { platform, restore })
  if (!data.logged) return { logged: false }
  let avatar: string | undefined
  if (data.avatar) {
    try {
      const url = new URL(data.avatar.replace(/^http:/, 'https:'))
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        /(^|\.)(126\.net|163\.com|qq\.com|qlogo\.cn|gtimg\.cn|kgimg\.com|kugou\.com|kuwo\.cn)$/.test(
          url.hostname,
        )
      )
        avatar = url.href
    } catch {
      avatar = undefined
    }
  }
  return {
    logged: true,
    nickname: data.nickname?.trim() || undefined,
    avatar,
    account: data.account || undefined,
  }
}
export async function saveText(title: string, platform: Platform, text: string) {
  return saveTextFile(title + '-' + names[platform], text)
}
export async function saveTextFile(filename: string, text: string) {
  const content = '\ufeff' + text + '\r\n'
  if (native) return invoke<string>('save_export', { filename, content })
  const a = document.createElement('a')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  a.href = url
  a.download = filename + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  return '已发起浏览器下载'
}
