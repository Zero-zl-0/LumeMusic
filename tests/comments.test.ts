import { describe, it, expect, vi } from 'vitest'
import { fetchComments, parseComments, type CommentSort } from '../src/adapters/comments'
import type { Http, HttpRequest, Platform, SongMeta } from '../src/core/source-engine/types'
import { coverScale } from '../src/core/artwork'

const song = (platform: Platform): SongMeta => ({
  platform,
  id: '88',
  artist: '合奏',
  album: '合集',
  title: '样本',
  duration: 183,
  vip: true,
})
const sample: Record<Platform, unknown> = {
  netease: {
    code: 200,
    total: 86,
    hasMore: true,
    hotComments: [
      {
        commentId: 22,
        user: { nickname: '晨风', avatarUrl: 'http://img.example.org/a.jpg' },
        likedCount: 25,
        content: '见面啦',
        beReplied: [{ content: '出发吧' }],
        time: 1765455000000,
      },
    ],
  },
  qq: {
    code: 0,
    req: {
      code: 0,
      data: {
        CommentList: {
          Total: 28,
          HasMore: 1,
          Comments: [
            {
              CmId: '123',
              SeqNo: 'next-1',
              Nick: '风',
              Content: '喜欢这首歌',
              PraiseNum: 9,
              PubTime: 1765455000,
            },
          ],
        },
      },
    },
  },
  kugou: {
    status: 1,
    count: 60,
    list: [
      {
        id: 3,
        user_name: '树',
        content: '很好听',
        addtime: '2026-07-11 13:00:03',
        like: { likenum: 9 },
      },
    ],
  },
  kuwo: {
    code: '200',
    hot_comments_counts: '24',
    hot_comments: [{ id: '10', u_name: '山', msg: '正好', like_num: '8', time: '1765455000' }],
  },
}
function fixture(value: unknown) {
  return vi.fn<Http>(async ({ url }: HttpRequest) => ({
    status: 200,
    headers: {},
    url,
    body: JSON.stringify(value),
    binary: false,
  }))
}
describe('歌曲评论', () => {
  it.each(['netease', 'qq', 'kugou', 'kuwo'] as const)('解析 %s 热门评论', async (p) => {
    const read = fixture(sample[p])
    const result = await fetchComments(read, { ...song(p), details: { songId: '636' } }, 'hot', 2)
    expect(read).toHaveBeenCalledTimes(1)
    expect(result.items).toHaveLength(1)
    expect(result.items[0].likes).toBeGreaterThan(0)
    expect(result.items[0].date).toMatch(/^\d{4}-\d\d-\d\d$/)
    const url = new URL(read.mock.calls[0][0].url)
    expect(url.protocol).toBe('https:')
    if (p === 'qq') {
      expect(read.mock.calls[0][0].body).toContain('"BizId":"636"')
      expect(read.mock.calls[0][0].body).toContain('"PageNum":1')
    } else
      expect(url.searchParams.get({ netease: 'offset', kugou: 'p', kuwo: 'start' }[p])).toBe(
        p === 'kugou' ? '2' : '12',
      )
    if (p === 'kuwo') expect(result.more).toBe(false)
    if (p === 'netease')
      expect(result.items[0]).toMatchObject({ reply: '出发吧', avatar: 'https://img.example.org/a.jpg' })
  })
  it('仅有 QQ mid 时用歌曲详情解析数字 ID', async () => {
    const read = fixture(sample.qq)
    read.mockResolvedValueOnce({
      status: 200,
      headers: {},
      url: '',
      binary: false,
      body: JSON.stringify({ req: { data: { track_info: { id: 107 } } } }),
    })
    await fetchComments(read, { ...song('qq'), id: 'xyz&key=1' }, 'latest', 1)
    expect(read.mock.calls[1][0].body).toContain('"BizId":"107"')
    expect(read.mock.calls[1][0].body).toContain('GetNewCommentList')
  })
  it('QQ 最新评论按游标翻页，阻止重复页', async () => {
    const read = fixture(sample.qq)
    const track = { ...song('qq'), details: { songId: '123' } }
    const first = await fetchComments(read, track, 'latest', 1)
    expect(first.cursor).toBe('next-1')
    await expect(fetchComments(read, track, 'latest', 2, undefined, first.cursor)).rejects.toThrow(
      '下一页',
    )
    expect(read.mock.calls[1][0].body).toContain('"LastCommentSeqNo":"next-1"')
  })
  it('用户输入按纯文本处理，忽略坏记录和重复 ID', () => {
    const valid = {
      user: { nickname: '人', avatarUrl: 'file:///x' },
      commentId: 1,
      content: '你 &amp; 我<br>明天',
      likedCount: -4,
    }
    const response = parseComments('netease', 'latest', 1, {
      code: 200,
      more: false,
      comments: [null, {}, valid, valid],
    })
    expect(response.items).toHaveLength(1)
    expect(response.items[0]).toMatchObject({ text: '你 & 我\n明天', likes: 0, avatar: undefined })
    expect(response.more).toBe(false)
  })
  it('有明确的空列表时允许切换排序，服务错误和畸形评论不能冒充空列表', () => {
    expect(
      parseComments('kuwo', 'latest', 1, { code: 200, comments_counts: '0', comments: null }),
    ).toEqual({ items: [], total: 0, more: false })
    expect(() => parseComments('kugou', 'hot', 1, { status: 0 })).toThrow()
    expect(() =>
      parseComments('qq', 'latest', 1, { code: 0, comment: { commentlist: [{ bad: true }] } }),
    ).toThrow()
  })
  it('切换曲目后忽略旧响应且不继续发请求', async () => {
    const controller = new AbortController(),
      read = fixture(sample.netease)
    const pending = fetchComments(read, song('netease'), 'hot', 1, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await expect(
      fetchComments(read, song('netease'), 'latest', 1, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('分页和网络错误', async () => {
    const read = fixture(sample.qq)
    await expect(fetchComments(read, song('qq'), 'hot', 0)).rejects.toThrow('页码')
    expect(read).not.toHaveBeenCalled()
    for (const sort of ['hot', 'latest'] as CommentSort[]) {
      read.mockResolvedValueOnce({
        status: sort === 'hot' ? 403 : 200,
        headers: {},
        url: '',
        body: '<html>',
        binary: false,
      })
      await expect(fetchComments(read, song('netease'), sort, 1)).rejects.toThrow()
    }
  })
})
describe('圆形封面裁切', () => {
  function picture(top: number, bottom: number) {
    const data = new Uint8ClampedArray(80 * 80 * 4)
    for (let y = top; y < 80 - bottom; y++) for (let x = 0; x < 80; x++) data[(y * 80 + x) * 4] = x * 3
    return coverScale(data, 80)
  }
  it('只放大具有成对色条的封面', () => {
    expect(picture(10, 10)).toBeGreaterThan(1.35)
    expect(picture(10, 0)).toBe(1)
    expect(picture(0, 0)).toBe(1)
    expect(picture(40, 40)).toBe(1)
  })
})
