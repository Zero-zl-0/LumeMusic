import { retry, timed, keyOf, type Platform, type SongMeta } from '../source-engine/types'
export type Target = { platform: Platform; playlistId: string; code?: boolean }
export type Page = { title: string; total: number; songs: SongMeta[]; publicOnly?: boolean }
export type PlaylistReader = (target: Target, page: number, size: number) => Promise<Page>
export type Playlist = { id: string; title: string; tracks: import('../source-engine/types').Track[] }
const domains: Record<Platform, string[]> = {
  netease: ['music.163.com', '163cn.tv'],
  qq: ['y.qq.com', 'i.y.qq.com', 'url.cn', 'c.y.qq.com'],
  kugou: ['kugou.com', 'kugou.cn'],
  kuwo: ['kuwo.cn'],
}
export class PlaylistUrlMatcher {
  static async parse(
    raw: string,
    hint: Platform = 'netease',
    expand?: (url: string) => Promise<string>,
  ): Promise<Target> {
    const text = raw
      .normalize('NFKC')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .trim()
    if (/^\d{1,20}$/.test(text)) return { platform: hint, playlistId: text }
    const code = text.match(/(?:酷狗(?:音乐)?(?:歌单)?码|歌单码|酷狗码)[\s:【「#]*([\da-z]{4,32})/i)
    const match = text.match(
      /(?:https?:\/\/|(?:[\w-]+\.)*(?:music\.163\.com|y\.qq\.com|kugou\.com|kuwo\.cn|163cn\.tv)\/)[\w\-./?&%=+:~#@]+/i,
    )
    if (!match) {
      if (code) return { platform: 'kugou', playlistId: code[1], code: true }
      throw new Error('未识别歌单，请粘贴完整链接、酷狗码或纯数字 ID')
    }
    const url = new URL(
      match[0]
        .replace(/^https?:\/\//i, '')
        .replace(/^/, 'https://')
        .replace(/[.]+$/, ''),
    )
    const platform = (Object.keys(domains) as Platform[]).find((p) =>
      domains[p].some((h) => url.hostname === h || url.hostname.endsWith('.' + h)),
    )
    if (!platform || url.username || url.password || url.port) throw new Error('不支持的分享域名')
    const route = decodeURIComponent(url.pathname + url.search + url.hash)
    if (/\/(song|album|artist|songdetail)([/?=]|$)/i.test(route)) throw new Error('请使用歌单链接')
    const composite = route.match(/\/(?:songlist\/)?(gcid_[a-z\d]+|collection_[\d_]+)(?:[/?#]|$)/i)
    if (platform === 'kugou' && composite) return { platform, playlistId: composite[1] }
    const path = route.match(
      /\/(?:playlist(?:_detail|detail)?|playsquare|diss|special(?:\/single)?|gcid|list|single)\/(\d{1,20})(?:\.html|[/?&#]|$)/i,
    )
    const param = route.match(
      /[?&#](?:id|disstid|playlistid|specialid|listid|pid|dissid)=(\d{1,20})(?:[&#]|$)/i,
    )
    const id = path?.[1] ?? param?.[1]
    if (id) return { platform, playlistId: id }
    if (expand) {
      const finalUrl = await retry(() => timed(() => expand(url.href)), 2)
      if (finalUrl !== url.href) return this.parse(finalUrl, platform)
    }
    if (code) return { platform: 'kugou', playlistId: code[1], code: true }
    throw new Error('短链未能解析，请复制打开后的歌单链接')
  }
}
export async function importPlaylist(
  target: Target,
  read: PlaylistReader,
  save: (p: Playlist) => Promise<void>,
  progress: (percent: number) => void,
  signal?: AbortSignal,
) {
  const size = 50
  const page = (n: number) =>
    retry(
      async () => {
        const data = await timed(() => read(target, n, size), 20000)
        if (!Number.isSafeInteger(data.total) || data.total < 1 || data.total > 50000)
          throw new Error('歌单为空、不可见或超过五万首')
        if (data.songs.length !== Math.min(size, data.total - (n - 1) * size))
          throw new Error('第 ' + n + ' 页曲目不完整')
        return data
      },
      3,
      signal,
    )
  progress(0)
  const first = await page(1)
  const count = Math.ceil(first.total / size)
  const pages: SongMeta[][] = [first.songs]
  let next = 2,
    done = 1,
    failed = false
  const report = () => progress(Math.floor((done * 99) / count))
  report()
  const work = async () => {
    while (!failed && next <= count) {
      const n = next++
      const part = await page(n)
      if (part.total !== first.total) throw new Error('歌单已变动，请重新导入')
      signal?.throwIfAborted()
      if (failed) return
      pages[n - 1] = part.songs
      done++
      report()
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, count - 1) }, work))
  } catch (e) {
    failed = true
    throw e
  }
  signal?.throwIfAborted()
  const tracks = Array.from(new Map(pages.flat().map((t) => [keyOf(t), t])).values())
  const result = {
    id: target.platform + ':' + target.playlistId,
    title: (first.title || '歌单 ' + target.playlistId) + (first.publicOnly ? '（公开曲目）' : ''),
    tracks,
  }
  await save(result)
  progress(100)
  return result
}
