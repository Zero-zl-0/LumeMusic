import { createOfficial } from '../src/adapters/official'
import { describe, it, expect, vi } from 'vitest'
import {
  rememberSearch,
  matchingHistory,
  localMatches,
  orderResults,
  catalogs,
  searchProviders,
  searchPlatform,
} from '../src/core/search'
import { resolveStreams } from '../src/core/source-engine/fallback-resolver'
import type { ISourcePlugin, Platform, SongMeta } from '../src/core/source-engine/types'
const track = (platform: Platform, id = '1', title = '不可思议'): SongMeta => ({
  platform,
  id,
  title,
  artist: '金莎',
  album: '同名专辑',
  duration: 200,
})
function source(platform: Platform, lx = false): ISourcePlugin {
  return {
    meta: {
      name: 'test',
      id: lx ? 'lx.example' : platform,
      author: 'test',
      version: '1.0.0',
      homepage: 'https://example.org',
      supportedPlatforms: lx ? ['netease', 'qq'] : [platform],
      qualities: ['128k'],
      ...(lx ? { protocol: 'lx', abilities: { netease: ['128k'], qq: ['128k'] } } : {}),
    },
    search: vi.fn(async () => [track(platform)]),
    getMusicUrl: vi.fn(async (t, q) => ({ quality: q, url: 'https://example.org/' + t.platform })),
    getLyric: async () => ({ format: 'lrc', original: '' }),
    getPic: async () => '',
  }
}
describe('搜索历史', () => {
  it('跳过空白，中文、全角、大小写、空格统一去重，保留最近写法', () => {
    expect(rememberSearch(['星 星', 'ABC', '旧词'], '  ａＢc  ')).toEqual(['ａＢc', '星 星', '旧词'])
    expect(rememberSearch(['不可思议', '金莎'], ' 金莎 ')).toEqual(['金莎', '不可思议'])
    expect(rememberSearch(['稳定'], '  ')).toEqual(['稳定'])
    expect(matchingHistory(['Hello World', '星 星', '不可思议'], ' HELLO   Ｗ')).toEqual(['Hello World'])
  })
  it('只留 20 个最近词条，保持原数组不变', () => {
    const history = Array.from({ length: 20 }, (_, i) => String(i))
    const updated = rememberSearch(history, '新词')
    expect(updated).toHaveLength(20)
    expect(updated.at(-1)).toBe('18')
    expect(history.at(-1)).toBe('19')
  })
})
describe('平台搜索和 LX 播放', () => {
  it('单独开启洛雪时可以查询四个平台，再用相同平台和 ID 交给 LX 播放', async () => {
    const lx = source('netease', true)
    lx.meta.supportedPlatforms = ['netease', 'qq', 'kugou', 'kuwo']
    lx.meta.abilities = { netease: ['128k'], qq: ['128k'], kugou: ['128k'], kuwo: ['128k'] }
    const indexes = lx.meta.supportedPlatforms.map((p) => source(p))
    const active = [lx]
    const search = searchProviders(active, indexes)
    expect(active).toEqual([lx])
    for (const platform of lx.meta.supportedPlatforms) {
      const matches = catalogs(search, platform)
      expect(matches).toHaveLength(1)
      expect(matches[0]).not.toHaveProperty('getMusicUrl')
      const { items } = await searchPlatform(search, platform, '不可思议', 1)
      expect(items).toEqual([track(platform)])
      const result = await resolveStreams(track(platform), active, 'hires', undefined, false, {
        indexes,
      }).next()
      expect(result.value?.source).toBe(lx)
      expect(result.value?.song).toEqual(items[0])
      expect(result.value?.stream.url).toBe('https://example.org/' + platform)
    }
    expect(lx.search).not.toHaveBeenCalled()
    for (const index of indexes) {
      expect(index.search).toHaveBeenCalledTimes(1)
      expect(index.getMusicUrl).not.toHaveBeenCalled()
    }
  })
  it('只补充 LX 已注册的平台，多个脚本或混合模式不重复搜索', async () => {
    const a = source('netease', true),
      b = source('qq', true)
    b.meta.id = 'lx.second'
    const indexes = [source('netease'), source('qq'), source('kuwo')]
    const providers = searchProviders([a, b, indexes[0]], indexes)
    expect(catalogs(providers, 'kuwo')).toHaveLength(0)
    expect(catalogs(providers, 'qq')).toHaveLength(1)
    expect(catalogs(providers, 'netease')).toHaveLength(1)
    expect(searchProviders([], indexes)).toEqual([])
    expect(searchProviders([indexes[1]], indexes)).toEqual([indexes[1]])
  })
  it('只开 LX 时跨平台匹配仍可检索，所有候选用完后不会访问被关闭的播放源', async () => {
    const lx = source('netease', true)
    const indexes = [source('netease'), source('qq'), source('kuwo')]
    lx.getMusicUrl = vi.fn(async (t, quality) => {
      if (t.platform === 'netease') throw Error('无可用音频')
      return { quality, url: 'https://example.org/qq' }
    })
    const stream = resolveStreams(track('netease'), [lx], 'hires', undefined, true, { indexes })
    const next = await stream.next()
    expect(next.value?.source).toBe(lx)
    expect(next.value?.song.platform).toBe('qq')
    expect((await stream.next()).done).toBe(true)
    expect(indexes[0].search).not.toHaveBeenCalled()
    expect(indexes[1].search).toHaveBeenCalledTimes(1)
    expect(indexes[2].search).not.toHaveBeenCalled()
    for (const index of indexes) expect(index.getMusicUrl).not.toHaveBeenCalled()
  })
  it('独立请求指定平台和页码，不用 LX 进行曲库搜索', async () => {
    const qq = source('qq'),
      cloud = source('netease'),
      lx = source('qq', true)
    const items = await searchPlatform([qq, cloud, lx], 'qq', '不可思议', 3)
    expect(items.items).toEqual([track('qq')])
    expect(qq.search).toHaveBeenCalledWith('不可思议', 'qq', 3, 20)
    expect(lx.search).not.toHaveBeenCalled()
    expect(cloud.search).not.toHaveBeenCalled()
  })
  it('同平台局部失败也能看结果，不串平台', async () => {
    const bad = source('qq'),
      good = source('qq')
    bad.search = async () => {
      throw Error('offline')
    }
    good.search = async () => [track('qq'), track('netease')]
    const result = await searchPlatform([bad, good], 'qq', '不可思议', 1)
    expect(result.items).toEqual([track('qq')])
    expect(result.failed).toEqual(1)
    await expect(searchPlatform([bad], 'qq', '词', 1)).rejects.toThrow()
  })
  it('原名优先，去掉同一条曲目，保留不同平台和同名版本', () => {
    const items = [
      track('qq', '1', '不可思议的旅程'),
      track('qq', '2'),
      track('netease', '2'),
      track('qq', '2'),
    ]
    expect(orderResults(items, '不可思议')).toEqual([items[1], items[2], items[0]])
    expect(localMatches(items, '金莎  旅程')).toEqual([items[0]])
  })
  it('原平台 LX 失败时优先将匹配到的其他平台曲目交给 LX', async () => {
    const lx = source('netease', true),
      a = source('netease'),
      b = source('qq')
    lx.getMusicUrl = vi.fn(async (t, quality) => {
      if (t.platform === 'netease') throw Error('不可用')
      return { quality, url: 'https://example.org/qq' }
    })
    const first = await resolveStreams(track('netease'), [a, b, lx]).next()
    expect(first.value?.song.platform).toBe('qq')
    expect(first.value?.source).toBe(lx)
    expect(a.getMusicUrl).not.toHaveBeenCalled()
    expect(b.getMusicUrl).not.toHaveBeenCalled()
  })
  it('仅用 LX 时不请求官方音频，自动模式回退并解释失败', async () => {
    const a = source('netease'),
      lx = source('netease', true)
    lx.getMusicUrl = async () => {
      throw Error('接口拒绝')
    }
    const fail = vi.fn()
    const only = await resolveStreams(track('netease'), [a, lx], '128k', undefined, true, {
      lxOnly: true,
      onLXFailure: fail,
    }).next()
    expect(only.done).toBe(true)
    expect(fail).toHaveBeenCalledWith('LX 未返回可用地址')
    expect(a.getMusicUrl).not.toHaveBeenCalled()
    const normal = await resolveStreams(track('netease'), [a, lx]).next()
    expect(normal.value?.source).toBe(a)
  })
})

describe('离线曲目数据映射', () => {
  it('批量补充网易云封面和音质时去重并按歌曲 ID 关联', async () => {
    const api = createOfficial(async ({ url }) => {
      expect(new URL(url).searchParams.get('ids')).toBe('[1,2]')
      const songs = [
        { id: 2, album: { picUrl: 'https://example.org/2.jpg' }, sqMusic: { size: 10485760 } },
        { id: 1, album: { picUrl: 'http://example.org/1.jpg' } },
        { id: 3, album: { picUrl: 'https://example.org/3.jpg' } },
      ]
      return { url, status: 200, body: JSON.stringify({ songs }), headers: {}, binary: false }
    })
    expect(await api.neteaseDetails(['1', '1', '2', 'invalid'])).toEqual({
      '1': { cover: 'https://example.org/1.jpg' },
      '2': { cover: 'https://example.org/2.jpg', sizes: { flac: '10.00MB' } },
    })
  })
})
