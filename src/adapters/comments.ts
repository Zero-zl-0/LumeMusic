import { https, names, type Http, type Platform, type SongMeta } from '../core/source-engine/types'

export type CommentSort = 'hot' | 'latest'
export interface SongComment {
  id: string
  user: string
  avatar?: string
  text: string
  date: string
  likes: number
  reply?: string
}
export interface CommentPage {
  items: SongComment[]
  total?: number
  more: boolean
  cursor?: string
}
export const pageSize = 12
type Row = Record<string, unknown>
function obj(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}
function first(value: unknown) {
  return obj(Array.isArray(value) ? value[0] : null)
}
function clean(value: unknown, max = 3000): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value)
    .slice(0, max)
    .replace(/<br\s*\/?>|\\n/gi, '\n')
    .replace(/<\/?(?:a|b|em|span|img)\b[^>]*>/gi, '')
    .replace(
      /&(?:nbsp|amp|quot|lt|gt|#39);/g,
      (k) =>
        ({ '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#39;': "'" })[k] ?? k,
    )
    .trim()
}
function positive(value: unknown) {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return undefined
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined
}
function dateOf(time: unknown): string {
  const raw = clean(time, 36)
  const date = raw.match(/^(\d{4}-\d\d-\d\d)(?:\s|T|$)/)
  if (date) return date[1]
  const value = positive(raw)
  if (!value) return ''
  const d = new Date(value < 1e11 ? value * 1000 : value)
  if (!Number.isFinite(d.getTime())) return ''
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((v) => String(v).padStart(2, '0'))
    .join('-')
}
function avatar(value: unknown) {
  const raw = clean(value, 2048)
    .replace(/^(http:)?\/\//i, 'https://')
    .replace('{size}', '100')
  const result = https.safeParse(raw)
  return result.success ? result.data : undefined
}
function format(p: Platform, r: Row): SongComment | undefined {
  const user = obj(r.user)

  const fields = () => {
    switch (p) {
      case 'netease':
        return [
          r.commentId,
          user.nickname,
          user.avatarUrl,
          r.content,
          r.time,
          r.likedCount,
          first(r.beReplied).content,
        ]
      case 'qq':
        return [
          r.CmId,
          r.Nick,
          r.Avatar,
          r.Content,
          r.PubTime,
          r.PraiseNum,
          first(r.RepliedComments).Content,
        ]
      case 'kugou':
        return [r.id, r.user_name, r.user_pic, r.content, r.addtime, obj(r.like).likenum, r.pcontent]
      case 'kuwo':
        return [r.id, r.u_name, r.u_pic, r.msg, r.time, r.like_num, undefined]
    }
  }
  const [key, who, pic, body, at, num, parent] = fields()
  const text = clean(body)
  if (!text) return
  const author = clean(who, 100) || '听众'
  const reply = clean(parent, 500)
  return {
    id: clean(key, 128) || [author, clean(at), text.slice(0, 64)].join('-'),
    user: author,
    avatar: avatar(pic),
    text,
    date: dateOf(at),
    likes: positive(num) ?? 0,
    reply: reply && reply !== text ? reply : undefined,
  }
}
export function parseComments(
  platform: Platform,
  sort: CommentSort,
  page: number,
  payload: unknown,
): CommentPage {
  const r = obj(payload)
  const hot = sort === 'hot'
  const invalid = new Error(names[platform] + '暂未提供评论，请稍后重试')
  let rows: unknown, count: unknown, hasMore: unknown
  switch (platform) {
    case 'netease':
      if (Number(r.code) !== 200) throw invalid
      rows = hot ? r.hotComments : r.comments
      count = r.total
      hasMore = hot ? r.hasMore : r.more
      break
    case 'qq': {
      const req = obj(r.req)
      if (r.code !== 0 || req.code !== 0) throw invalid
      const data = obj(obj(req.data).CommentList)
      rows = data.Comments
      count = data.Total
      if (data.HasMore !== undefined) hasMore = Number(data.HasMore) === 1
      break
    }
    case 'kugou':
      if (Number(r.status) !== 1) throw invalid
      rows = r.list
      count = r.count
      break
    case 'kuwo':
      if (Number(r.code) !== 200) throw invalid
      rows = hot ? r.hot_comments : r.comments
      count = hot ? r.hot_comments_counts : r.comments_counts
  }
  const total = positive(count)
  if (rows == null && total === 0) return { items: [], total, more: false }
  if (!Array.isArray(rows)) throw invalid
  const seen = new Set<string>()
  const items = rows.slice(0, 50).flatMap((raw: unknown) => {
    const row = format(platform, obj(raw))
    if (!row || seen.has(row.id)) return []
    seen.add(row.id)
    return [row]
  })
  if (rows.length && !items.length) throw invalid
  const more =
    items.length > 0 &&
    (typeof hasMore === 'boolean'
      ? hasMore
      : total !== undefined
        ? page * pageSize < total
        : rows.length === pageSize)
  if (platform === 'qq' && !hot) {
    const cursor = clean(obj(rows.at(-1)).SeqNo, 100)
    return { items, total, more: more && !!cursor, cursor }
  }
  return { items, total, more }
}

export async function fetchComments(
  http: Http,
  track: SongMeta,
  sort: CommentSort,
  page: number,
  signal?: AbortSignal,
  cursor = '',
): Promise<CommentPage> {
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new Error('评论页码超出范围')
  const read = async (url: string, body?: string): Promise<unknown> => {
    signal?.throwIfAborted()
    const res = await http({
      url,
      ...(body ? { method: 'POST', body, headers: { 'Content-Type': 'application/json' } } : {}),
      timeoutMs: 8200,
      maxBytes: 2097152,
    })
    signal?.throwIfAborted()
    if (res.status !== 200) throw new Error('评论加载失败（HTTP ' + res.status + '）')
    try {
      return JSON.parse(res.body)
    } catch {
      throw new Error('平台返回的评论格式无法识别')
    }
  }
  const hot = sort === 'hot'
  const offset = (page - 1) * pageSize
  const id = encodeURIComponent(track.id)
  let url: string
  switch (track.platform) {
    case 'netease':
      url =
        'https://music.163.com/api/v1/resource/' +
        (hot ? 'hotcomments' : 'comments') +
        '/R_SO_4_' +
        id +
        '?limit=' +
        pageSize +
        '&offset=' +
        offset
      break
    case 'qq': {
      let key = track.details?.songId
      if (!key || !/^\d+$/.test(key)) {
        const data = {
          comm: { format: 'json', ct: 24, cv: 0 },
          req: {
            module: 'music.pf_song_detail_svr',
            method: 'get_song_detail_yqq',
            param: { song_mid: track.id },
          },
        }
        const res = obj(
          await read(
            'https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=' +
              encodeURIComponent(JSON.stringify(data)),
          ),
        )
        key = clean(obj(obj(obj(res.req).data).track_info).id)
        if (!/^\d+$/.test(key)) throw new Error('未找到 QQ 音乐的歌曲编号')
      }
      if (!hot && page > 1 && !cursor) throw new Error('缺少上一页的评论位置，请返回首页')
      const payload = JSON.stringify({
        comm: { format: 'json', ct: 24, cv: 4747474, platform: 'yqq.json', uin: 0 },
        req: {
          module: 'music.globalComment.CommentRead',
          method: hot ? 'GetHotCommentList' : 'GetNewCommentList',
          param: {
            BizType: 1,
            BizId: key,
            PageNum: page - 1,
            PageSize: pageSize,
            LastCommentSeqNo: cursor,
            HotType: 1,
            WithAirborne: 0,
            PicEnable: 1,
          },
        },
      })
      const data = await read('https://u.y.qq.com/cgi-bin/musicu.fcg', payload)
      const parsed = parseComments(track.platform, sort, page, data)
      if (cursor && parsed.cursor === cursor) throw new Error('平台没有返回下一页，请刷新评论')
      return parsed
    }
    case 'kugou': {
      const params =
        'code=fc4be23b4e972707f36b8a828a93ba8a&p=' + page + '&pagesize=' + pageSize + '&extdata=' + id
      url =
        'https://mcomment.kugou.com/' +
        (hot
          ? 'r/v1/rank/topliked?' + params + '&ver=10&schash=' + id + '&appid=1005&clientver=11409'
          : 'index.php?r=commentsv2/getCommentWithLike&' + params)
      break
    }
    case 'kuwo':
      url =
        'https://ncomment.kuwo.cn/com.s?f=web&type=' +
        (hot ? 'get_rec_comment' : 'get_comment') +
        '&aapiver=1&prod=kwplayer_ar_10.5.2.0&digest=15&sid=' +
        id +
        '&start=' +
        offset +
        '&msgflag=1&count=' +
        pageSize +
        '&newver=3&uid=0'
  }
  return parseComments(track.platform, sort, page, await read(url))
}
