import { describe, expect, it } from 'vitest'
import { createOfficial, mapRecommendations } from '../src/adapters/official'

const response = (url: string, body: unknown) => ({
  url,
  status: 200,
  body: JSON.stringify(body),
  headers: {},
  binary: false,
})

describe('发现音乐推荐歌单', () => {
  it('解析四个平台的推荐歌单字段', () => {
    expect(
      mapRecommendations('netease', {
        result: [
          {
            id: 1,
            name: '网易云推荐',
            picUrl: 'https://example.org/ne.jpg',
            playCount: 12345,
            trackCount: 20,
          },
        ],
      }),
    ).toEqual([
      {
        platform: 'netease',
        id: '1',
        title: '网易云推荐',
        cover: 'https://example.org/ne.jpg',
        playCount: 12345,
        trackCount: 20,
      },
    ])
    expect(
      mapRecommendations('qq', {
        playlist: {
          data: {
            FeedRsp: {
              List: [
                {
                  Playlist: {
                    basic: {
                      tid: 2,
                      title: 'QQ 推荐',
                      desc: '描述<br>换行',
                      creator: { nick: '作者' },
                      cover: { medium_url: 'https://example.org/qq.jpg' },
                      play_cnt: 8888,
                      song_cnt: 15,
                    },
                  },
                },
              ],
            },
          },
        },
      }),
    ).toEqual([
      {
        platform: 'qq',
        id: '2',
        title: 'QQ 推荐',
        cover: 'https://example.org/qq.jpg',
        description: '描述 换行',
        author: '作者',
        playCount: 8888,
        trackCount: 15,
      },
    ])
    expect(
      mapRecommendations('kugou', {
        plist: {
          list: {
            info: [
              {
                specialid: 3,
                specialname: '酷狗推荐',
                imgurl: 'https://example.org/kg/{size}.jpg',
                username: '酷狗',
                intro: '介绍',
                playcount: 666,
                songcount: 12,
              },
            ],
          },
        },
      }),
    ).toEqual([
      {
        platform: 'kugou',
        id: '3',
        title: '酷狗推荐',
        cover: 'https://example.org/kg/400.jpg',
        description: '介绍',
        author: '酷狗',
        playCount: 666,
        trackCount: 12,
      },
    ])
    expect(
      mapRecommendations('kuwo', {
        code: 200,
        data: {
          data: [
            {
              id: 4,
              name: '酷我推荐',
              img: 'https://example.org/kw.jpg',
              uname: '酷我',
              digest: '推荐',
              listencnt: 999,
              total: 8,
            },
          ],
        },
      }),
    ).toEqual([
      {
        platform: 'kuwo',
        id: '4',
        title: '酷我推荐',
        cover: 'https://example.org/kw.jpg',
        description: '推荐',
        author: '酷我',
        playCount: 999,
        trackCount: 8,
      },
    ])
  })
  it('按平台选择推荐接口并限制返回数量', async () => {
    const requests: string[] = []
    const api = createOfficial(async ({ url }) => {
      requests.push(url)
      const host = new URL(url).hostname
      if (host === 'music.163.com')
        return response(url, {
          code: 200,
          result: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: '歌曲' + (i + 1) })),
        })
      if (host === 'u.y.qq.com')
        return response(url, {
          code: 0,
          playlist: {
            data: {
              FeedRsp: {
                List: Array.from({ length: 20 }, (_, i) => ({
                  Playlist: { basic: { tid: i + 1, title: 'QQ' + (i + 1) } },
                })),
              },
            },
          },
        })
      if (host === 'm.kugou.com')
        return response(url, {
          plist: {
            list: {
              info: Array.from({ length: 20 }, (_, i) => ({
                specialid: i + 1,
                specialname: '酷狗' + (i + 1),
              })),
            },
          },
        })
      return response(url, {
        code: 200,
        data: {
          data: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: '酷我' + (i + 1) })),
        },
      })
    })
    for (const platform of ['netease', 'qq', 'kugou', 'kuwo'] as const) {
      const items = await api.recommend(platform, 6)
      expect(items).toHaveLength(6)
      expect(items[0].platform).toBe(platform)
      expect(items[0].id).toBe('1')
    }
    expect(requests[0]).toContain('personalized/playlist?limit=6')
    expect(requests[1]).toContain('GetRecommendWhole')
    expect(requests[2]).toContain('m.kugou.com/plist/index?json=true')
    expect(requests[3]).toContain('getRcmPlayList')
  })
})
