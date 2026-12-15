import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { personalCards, accountMixes } from '../src/adapters/personal'

const daily = readFileSync('src-tauri/src/daily.js', 'utf8')
const login = readFileSync('src-tauri/src/login.js', 'utf8')
function bridge(hostname: string) {
  const window: {
    __lumeDailyRequest: string
    __lumePlaylists: boolean
    __lumeDaily: Record<string, { songs: unknown[] }>
    __lumeLogin?: { logged: boolean; avatar?: string; account?: string }
  } = { __lumeDailyRequest: 'p', __lumePlaylists: true, __lumeDaily: {} }
  return {
    window,
    location: { hostname, origin: 'https://' + hostname },
    crypto,
    TextEncoder,
    URL,
    URLSearchParams,
    btoa,
    setTimeout: () => 0,
    document: {
      cookie: '',
      visibilityState: 'hidden',
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    fetch: async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes('account/get')
          ? {
              account: { id: 526 },
              profile: { nickname: '用户', avatarUrl: 'https://p1.music.126.net/avatar' },
            }
          : url.includes('recommend/resource')
            ? { code: 200, recommend: [{ id: 11, name: '我的歌单' }] }
            : { code: 200, data: { dailySongs: [{ id: 9 }] } },
    }),
  }
}
describe('账号发现页', () => {
  it('头像与账号标识分离，同时查询歌曲和歌单互不覆盖', async () => {
    const context = bridge('music.163.com')
    await runInNewContext(login, context)
    expect(context.window.__lumeLogin).toMatchObject({
      logged: true,
      avatar: 'https://p1.music.126.net/avatar',
    })
    expect(context.window.__lumeLogin?.account).toHaveLength(64)
    const playlists = runInNewContext(daily, context)
    context.window.__lumeDailyRequest = 'd'
    context.window.__lumePlaylists = false
    await Promise.all([playlists, runInNewContext(daily, context)])
    expect(context.window.__lumeDaily.d.songs).toEqual([{ id: 9 }])
    expect(personalCards('netease', context.window.__lumeDaily.p.songs)[0]).toMatchObject({
      id: '11',
      title: '我的歌单',
    })
  })
  it('QQ 账号歌单独立于只有功能入口的日推流，过滤无效数据和重复歌单', async () => {
    const context = bridge('y.qq.com')
    context.document.cookie = 'musicid=123; qm_keyst=test'
    const basic = {
      tid: 34,
      title: '歌单',
      cover: { medium_url: 'http://y.gtimg.cn/1.jpg' },
      creator: { nick: '作者' },
      song_cnt: 42,
    }
    const requests: string[] = []
    await runInNewContext(daily, {
      ...context,
      fetch: async (_url: string, options: RequestInit) => {
        const body = JSON.parse(String(options.body))
        requests.push(body.playlist?.method ?? body.feed?.method)
        expect(options.credentials).toBe('include')
        expect(body.comm.uin).toBe('123')
        expect(body.playlist.module).toBe('music.playlist.PlaylistSquare')
        return {
          ok: true,
          json: async () => ({
            playlist: {
              code: 0,
              data: {
                List: [
                  { Playlist: { basic } },
                  { Playlist: { basic } },
                  { Playlist: { basic: { tid: 0 } } },
                  null,
                ],
              },
            },
          }),
        }
      },
    })
    expect(requests).toEqual(['GetRecommendFeed'])
    expect(personalCards('qq', context.window.__lumeDaily.p.songs)).toEqual([
      {
        platform: 'qq',
        id: '34',
        title: '歌单',
        cover: 'https://y.gtimg.cn/1.jpg',
        author: '作者',
        trackCount: 42,
      },
    ])
  })
  it('QQ 登录失效时不请求匿名歌单', async () => {
    const context = bridge('y.qq.com')
    let requests = 0
    await runInNewContext(daily, {
      ...context,
      fetch: async () => {
        requests++
      },
    })
    expect(requests).toBe(0)
    expect(context.window.__lumeDaily.p).toMatchObject({ ok: false, error: '请先登录 QQ 音乐' })
  })
  it.each(['www.kugou.com', 'www.kuwo.cn'])('只提取 %s 专属区域的歌单', async (host) => {
    const context = bridge(host)
    const section = {
      querySelectorAll: () => [
        {
          href: context.location.origin + '/playlist_detail/15',
          title: '个性化',
          querySelector: () => null,
        },
      ],
    }
    const doc = {
      querySelectorAll: () => [
        {
          textContent: '公开推荐',
          closest: () => {
            throw Error('公开区域')
          },
        },
        { textContent: '猜你喜欢', closest: () => section },
      ],
    }
    await runInNewContext(daily, { ...context, document: doc })
    expect(context.window.__lumeDaily.p.songs[0]).toMatchObject({ id: '15', title: '个性化' })
  })
  it('仅用当前账号已同步的同平台曲目生成收藏精选', () => {
    const track = {
      id: '11',
      platform: 'kuwo' as const,
      artist: '歌手',
      title: '歌名',
      duration: 100,
      album: '',
    }
    const library = [
      { id: 'other', title: '其他', tracks: [{ ...track, id: '12' }] },
      { id: 'mine', title: '我的', tracks: [track, track, { ...track, platform: 'qq' as const }] },
    ]
    expect(accountMixes('kuwo', [], library)).toEqual([])
    expect(accountMixes('kuwo', ['mine'], library)[0].tracks).toEqual([track])
  })
})
