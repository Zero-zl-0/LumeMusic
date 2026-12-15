import { invoke } from '@tauri-apps/api/core'
import { desktop } from './platform'
import { mapDailySongs } from './official'
import type { Playlist } from '../core/playlist/importer'
import { names, type Platform } from '../core/source-engine/types'

export const dailyPlatforms: readonly Platform[] = ['netease', 'qq']

export function supportsDaily(platform: Platform) {
  return dailyPlatforms.includes(platform)
}

export async function dailyPlaylist(platform: Platform): Promise<Playlist> {
  if (!desktop) throw new Error('账号每日推荐目前仅支持桌面客户端')
  if (!supportsDaily(platform)) throw new Error('该平台网页登录暂不支持账号每日推荐，请使用公开推荐歌单')
  const raw = await invoke<string>('platform_daily', { platform })
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('平台每日推荐数据格式异常')
  const tracks = mapDailySongs(platform, parsed)
  if (!tracks.length) throw new Error('平台返回的每日推荐中没有可识别的歌曲')
  return { id: 'daily:' + platform, title: names[platform] + ' · 每日推荐', tracks }
}
