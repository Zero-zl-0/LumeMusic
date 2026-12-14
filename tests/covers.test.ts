import { describe, it, expect, vi } from 'vitest'
import { createOfficial } from '../src/adapters/official'
import type { Http, HttpRequest, Platform, SongMeta } from '../src/core/source-engine/types'

function reply(url: string, body: unknown) {
  return {
    status: 200,
    headers: {},
    url,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    binary: false,
  }
}
function song(platform: Platform, id: string): SongMeta {
  return { platform, id, title: '歌', artist: 'A', album: '', duration: 1 }
}

describe('缺失封面补齐', () => {
  it('网易云搜索结果缺少封面时用歌曲详情补齐', async () => {
    const calls: string[] = []
    const http = vi.fn<Http>(async ({ url }: HttpRequest) => {
      calls.push(url)
      if (url.includes('search/get/web')) {
        return reply(url, {
          result: {
            songs: [
              {
                id: 247577,
                name: '不可思议',
                artists: [{ name: '金莎' }],
                album: { name: '不可思议金选' },
                fee: 1,
                duration: 260000,
              },
            ],
          },
        })
      }
      if (url.includes('song/detail')) {
        return reply(url, {
          songs: [
            {
              id: 247577,
              name: '不可思议',
              ar: [{ name: '金莎' }],
              al: { name: '不可思议金选', picUrl: 'https://p2.music.126.net/cover/247577.jpg' },
              dt: 260000,
              fee: 1,
              h: { size: 8000000 },
            },
          ],
        })
      }
      throw new Error('unexpected ' + url)
    })
    const { plugins } = createOfficial(http)
    const netease = plugins.find((p) => p.meta.id === 'netease')!
    const items = await netease.search('不可思议', 'netease', 1, 20)
    expect(items).toHaveLength(1)
    expect(items[0].cover).toBe('https://p2.music.126.net/cover/247577.jpg')
    expect(items[0].details?.sizes?.['320k']).toBeDefined()
    expect(calls.some((url) => url.includes('song/detail'))).toBe(true)
  })

  it('已有封面时不额外请求详情', async () => {
    const http = vi.fn<Http>(async ({ url }: HttpRequest) =>
      reply(url, {
        result: {
          songs: [
            {
              id: 1,
              name: '歌',
              artists: [{ name: 'A' }],
              album: { name: '专辑', picUrl: 'https://p2.music.126.net/a.jpg' },
              duration: 1000,
            },
          ],
        },
      }),
    )
    const { plugins } = createOfficial(http)
    const netease = plugins.find((p) => p.meta.id === 'netease')!
    const items = await netease.search('歌', 'netease', 1, 20)
    expect(items[0].cover).toBe('https://p2.music.126.net/a.jpg')
    expect(http).toHaveBeenCalledTimes(1)
  })

  it('cover 按平台查询缺失封面，已有封面直接返回', async () => {
    const http = vi.fn<Http>(async ({ url }: HttpRequest) => {
      if (url.includes('song/detail'))
        return reply(url, {
          songs: [
            {
              id: 247577,
              name: '歌',
              ar: [{ name: 'A' }],
              al: { name: '专辑', picUrl: 'https://p2.music.126.net/x.jpg' },
              dt: 1000,
            },
          ],
        })
      if (url.includes('musicu.fcg'))
        return reply(url, { req: { data: { track_info: { album: { mid: '000MkMni19ClKG' } } } } })
      if (url.includes('play/getdata'))
        return reply(url, { data: { img: 'https://imge.kugou.com/stdmusic/cover.jpg' } })
      if (url.includes('artistpicserver.kuwo.cn'))
        return reply(url, 'https://artistpicserver.kuwo.cn/pic/1.jpg')
      throw new Error('unexpected ' + url)
    })
    const { cover } = createOfficial(http)
    expect(await cover(song('netease', '247577'))).toBe('https://p2.music.126.net/x.jpg')
    expect(await cover(song('qq', '0039MnYb0qxYhV'))).toBe(
      'https://y.gtimg.cn/music/photo_new/T002R300x300M000000MkMni19ClKG.jpg',
    )
    expect(await cover(song('kugou', 'HASH'))).toBe('https://imge.kugou.com/stdmusic/cover.jpg')
    expect(await cover(song('kuwo', '123'))).toBe('https://artistpicserver.kuwo.cn/pic/1.jpg')
    const before = http.mock.calls.length
    expect(await cover({ ...song('netease', '247577'), cover: 'https://x.y/z.jpg' })).toBe(
      'https://x.y/z.jpg',
    )
    expect(http.mock.calls.length).toBe(before)
  })

  it('QQ 歌曲没有专辑时返回空封面', async () => {
    const http = vi.fn<Http>(async ({ url }: HttpRequest) =>
      reply(url, { req: { data: { track_info: { album: { mid: '' } } } } }),
    )
    const { cover } = createOfficial(http)
    expect(await cover(song('qq', '0022MvUv1vVb2G'))).toBe('')
  })
})
