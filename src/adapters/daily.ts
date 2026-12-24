import { invoke } from '@tauri-apps/api/core'
import { native } from './platform'
import { mapDailySongs } from './official'
import type { Playlist } from '../core/playlist/importer'
import { names, type Platform } from '../core/source-engine/types'

export const dailyPlatforms: readonly Platform[] = ['netease', 'qq']

export function supportsDaily(platform: Platform) {
  return dailyPlatforms.includes(platform)
}

export function heartbeatQuery(revision?: number) {
  return {
    queryKey: ['heartbeat', revision],
    queryFn: heartbeatPlaylist,
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchOnReconnect: false,
  }
}

async function heartbeatPlaylist(): Promise<Playlist> {
  if (!native) throw new Error('请在客户端中登录网易云音乐')
  const raw = await invoke<string>('platform_daily', { platform: 'netease', heartbeat: true })
  const rows: unknown = JSON.parse(raw)
  const tracks = Array.isArray(rows) ? mapDailySongs('netease', rows) : []
  if (!tracks.length) throw new Error('暂时没有可用的心动推荐，请换一批')
  return { id: 'heartbeat', title: '心动模式', tracks }
}

export async function dailyPlaylist(platform: Platform): Promise<Playlist> {
  if (!native) throw new Error('账号每日推荐需要在客户端中查看')
  if (!supportsDaily(platform)) throw new Error('该平台网页登录暂不支持账号每日推荐，请使用公开推荐歌单')
  const raw = await invoke<string>('platform_daily', { platform })
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('平台每日推荐数据格式异常')
  const tracks = mapDailySongs(platform, parsed)
  if (!tracks.length) throw new Error('平台返回的每日推荐中没有可识别的歌曲')
  return { id: 'daily:' + platform, title: names[platform] + ' · 每日推荐', tracks }
}
