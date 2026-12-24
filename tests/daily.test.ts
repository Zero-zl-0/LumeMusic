import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { mapDailySongs } from '../src/adapters/official'

describe('网易云心动模式', () => {
  const script = readFileSync(new URL('../src-tauri/src/daily.js', import.meta.url), 'utf8')
  async function heartbeat(account: unknown, trackIds: { id: number }[]) {
    const results: Record<string, { ok: boolean; songs: unknown[]; error?: string }> = {}
    const requests: { url: string; body?: URLSearchParams }[] = []
    const replies = [
      { account },
      {
        playlist: [
          { specialType: 5, userId: 8, id: 10 },
          { specialType: 0, userId: 7, id: 11 },
          { specialType: 5, userId: 7, id: 12 },
        ],
      },
      { playlist: { trackIds } },
      { data: [{ songInfo: { id: 99, name: '推荐', ar: [{ name: '歌手' }], dt: 135000 } }, null] },
    ]
    await runInNewContext(script, {
      window: { __lumeDailyRequest: 'r1', __lumeHeartbeat: true, __lumeDaily: results },
      document: { cookie: '' },
      location: { hostname: 'music.163.com' },
      URLSearchParams,
      setTimeout: () => {},
      fetch: async (url: string, options: { body?: URLSearchParams }) => {
        requests.push({ url, body: options.body })
        return { ok: true, json: async () => ({ code: 200, ...replies.shift() }) }
      },
    })
    return { result: results.r1, requests }
  }
  it('仅从当前账号的喜欢歌单选歌，解析心动推荐中的 songInfo', async () => {
    const { result, requests } = await heartbeat({ id: 7 }, [{ id: 42 }])
    expect(result.ok).toBe(true)
    expect(requests[2].url).toContain('detail?id=12&')
    expect(requests[3].url).toContain('/playmode/intelligence/list')
    expect(requests[3].body?.get('songId')).toBe('42')
    expect(requests[3].body?.get('playlistId')).toBe('12')
    expect(mapDailySongs('netease', result.songs)).toMatchObject([{ id: '99', artist: '歌手' }])
  })
  it('登录失效或喜欢歌单为空时不请求心动推荐', async () => {
    const expired = await heartbeat(null, [])
    expect(expired.requests).toHaveLength(1)
    expect(expired.result.error).toContain('登录')
    const empty = await heartbeat({ id: 7 }, [])
    expect(empty.requests).toHaveLength(3)
    expect(empty.result.error).toContain('喜欢几首歌')
  })
})

describe('账号每日推荐歌曲映射', () => {
  it('把网易云每日推荐条目转换为可播放曲目并去重', () => {
    const songs = mapDailySongs('netease', [
      {
        id: 101,
        name: '每日歌曲',
        ar: [{ name: '歌手' }],
        al: { name: '专辑', picUrl: 'https://example.org/cover.jpg' },
        dt: 180000,
        fee: 1,
      },
      { id: 101, name: '重复歌曲', ar: [{ name: '歌手' }], al: { name: '专辑' }, dt: 180000 },
      { id: 102, name: '第二首', ar: [{ name: '其他歌手' }], al: { name: '专辑' }, dt: 90000 },
      { invalid: true },
    ])
    expect(songs.map((song) => song.id)).toEqual(['101', '102'])
    expect(songs[0]).toMatchObject({
      platform: 'netease',
      title: '每日歌曲',
      artist: '歌手',
      album: '专辑',
      duration: 180,
      cover: 'https://example.org/cover.jpg',
      vip: true,
    })
    expect(songs[1].duration).toBe(90)
  })
  it('映射 QQ 音乐每日推荐歌单条目', () => {
    const songs = mapDailySongs('qq', [
      {
        songmid: 'qqdaily1',
        songname: 'QQ 每日歌曲',
        singer: [{ name: '歌手 A' }],
        album: { mid: 'albummid', name: '专辑' },
        interval: 200,
        pay: { payplay: 0 },
      },
      {
        songmid: 'qqdaily2',
        songname: 'QQ 第二首',
        singer: [{ name: '歌手 B' }],
        album: { mid: 'albummid2', name: '专辑 2' },
        interval: 150,
      },
    ])
    expect(songs).toHaveLength(2)
    expect(songs[0]).toMatchObject({
      platform: 'qq',
      id: 'qqdaily1',
      title: 'QQ 每日歌曲',
      artist: '歌手 A',
      album: '专辑',
      duration: 200,
      cover: 'https://y.gtimg.cn/music/photo_new/T002R300x300M000albummid.jpg',
    })
  })
})
