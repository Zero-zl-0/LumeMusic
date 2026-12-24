import {
  keyOf,
  names,
  platforms,
  retry,
  songSchema,
  https,
  type Http,
  type Platform,
  type ISourcePlugin,
  type SongMeta,
  type Stream,
  type Quality,
  type Lyrics,
} from '../core/source-engine/types'
import { importPlaylist, type Playlist, type PlaylistReader, type Target, type Page } from '../core/playlist/importer'
import { log } from '../core/diagnostics'
type Obj = Record<string, unknown>
export type Recommendation = {
  platform: Platform
  id: string
  title: string
  cover?: string
  author?: string
  description?: string
  playCount?: number
  trackCount?: number
}
function obj(x: unknown): Obj {
  return x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : {}
}
function arr(x: unknown): Obj[] {
  return Array.isArray(x) ? x.map(obj) : []
}
function str(x: unknown) {
  return typeof x === 'string' || typeof x === 'number'
    ? String(x)
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .trim()
    : ''
}
function secure(x: unknown) {
  const r = https.safeParse(
    str(x)
      .replace(/^http:/, 'https:')
      .replace('{size}', '400'),
  )
  return r.success ? r.data : undefined
}
const enc = encodeURIComponent
const base = 'https://music.163.com/api/'
const qq = 'https://c.y.qq.com/'
const kg = 'https://www.kugou.com/'
// Use the formats actually reported for this track. Unknown size and zero
// are not evidence that a particular version exists.
function fileSizes(p: Platform, s: Obj) {
  const result: Partial<Record<Quality, string>> = {}
  function bytes(quality: Quality, input: unknown) {
    const n = Number(str(input))
    if (!Number.isSafeInteger(n) || n <= 0) return
    result[quality] = n < 1048576 ? (n / 1024).toFixed(2) + 'KB' : (n / 1048576).toFixed(2) + 'MB'
  }
  switch (p) {
    case 'netease':
      bytes('128k', obj(s.l ?? s.lMusic ?? s.bMusic).size)
      bytes('320k', obj(s.h ?? s.hMusic).size)
      bytes('flac', obj(s.sq ?? s.sqMusic).size)
      bytes('hires', obj(s.hr ?? s.hrMusic).size)
      break
    case 'qq': {
      const file = obj(s.file)
      bytes('128k', file.size_128mp3 ?? s.size128)
      bytes('320k', file.size_320mp3 ?? s.size320)
      bytes('flac', file.size_flac ?? s.sizeflac)
      bytes('hires', file.size_hires ?? s.sizehires)
      break
    }
    case 'kugou':
      bytes('128k', s.FileSize ?? s.filesize)
      bytes('320k', s.HQFileSize ?? s.filesize_320)
      bytes('flac', s.SQFileSize ?? s.filesize_flac)
      bytes('hires', s.ResFileSize ?? s.filesize_hires)
      break
    case 'kuwo': {
      const rates = new Map<string, Quality>([
        ['128', '128k'],
        ['320', '320k'],
        ['2000', 'flac'],
        ['4000', 'hires'],
      ])
      for (const entry of str(s.N_MINFO).split(';')) {
        const rate = entry.match(/(?:^|,)bitrate:(\d+)(?:,|$)/i)?.[1]
        const size = entry.match(/(?:^|,)size:(\d{1,8}(?:\.\d{1,6})?[kmg]?b)(?:,|$)/i)?.[1]
        const quality = rate && rates.get(rate)
        if (quality && size && parseFloat(size) > 0) result[quality] = size.toUpperCase()
      }
      break
    }
  }
  return Object.keys(result).length ? result : undefined
}
export function vipOf(platform: Platform, s: Obj): boolean | undefined {
  const pay = obj(s.payInfo)
  switch (platform) {
    case 'netease': {
      const fee = s.fee ?? obj(s.privilege).fee
      return fee == null ? undefined : Number(fee) === 1
    }
    case 'qq': {
      const flag = obj(s.pay).payplay ?? s.payplay
      return flag == null ? undefined : Number(flag) === 1
    }
    case 'kugou': {
      const flag = s.Privilege ?? s.privilege ?? s.privilege_128
      return flag == null ? undefined : Number(flag) === 10
    }
    case 'kuwo': {
      if (Number(pay.limitfree) === 1) return false
      const vip = obj(pay.feeType).vip
      if (vip == null) return undefined
      return (
        Number(vip) === 1 && (Number(pay.listen_fragment ?? s.tpay) === 1 || /^1+$/.test(str(pay.play)))
      )
    }
  }
}
export function mapTrack(platform: Platform, item: Obj): SongMeta {
  const s = platform === 'qq' && item.data ? obj(item.data) : item
  const album = obj(s.album ?? s.al)
  const mid = str(s.albummid ?? s.albumMid ?? album.mid)
  const file = str(s.filename ?? s.FileName ?? s.audio_name).split(' - ')
  const credits = [s.artists, s.ar, s.singer, s.authors, s.Singers].find(
    (value) => Array.isArray(value) && value.length,
  )
  const artists = arr(credits)
    .map((a) => {
      const id = str(a.id ?? a.author_id ?? a.SingerId ?? a.singer_id)
      const avatar = a.picUrl ?? a.img1v1Url ?? a.avatar
      return {
        name: str(a.name ?? a.author_name ?? a.SingerName),
        id: id && id !== '0' && id !== '-1' && id.length <= 256 ? id : undefined,
        avatar: avatar ? secure(avatar) : undefined,
      }
    })
    .filter((a) => a.name)
  const id = str(
    platform === 'qq'
      ? (s.songmid ?? s.mid)
      : platform === 'kugou'
        ? (s.FileHash ?? s.hash ?? s.Hash ?? s.hash_128)
        : platform === 'kuwo'
          ? (s.MUSICRID ?? s.musicrid ?? s.id ?? s.rid)
          : s.id,
  ).replace(/^MUSIC_/, '')
  const d = Number(
    s.duration ??
      s.dt ??
      s.interval ??
      s.Duration ??
      s.DURATION ??
      s.timelen ??
      s.timeLen ??
      s.timelength ??
      0,
  )
  const duration = platform === 'netease' || d > 20000 ? d / 1000 : d
  const title = str(
    s.songname ?? s.SongName ?? s.song_name ?? s.title ?? s.name ?? s.SONGNAME ?? s.NAME ?? file.at(-1),
  )
  const artist =
    artists.map((a) => a.name).join(' / ') ||
    str(
      s.artist ??
        s.ARTIST ??
        s.author_name ??
        s.singername ??
        s.SingerName ??
        (file.length > 1 ? file[0] : ''),
    ) ||
    '未知歌手'
  return songSchema.parse({
    platform,
    id,
    title,
    artist,
    album: str(album.name ?? s.albumname ?? s.AlbumName ?? s.album_name ?? s.ALBUM ?? s.album),
    duration,
    vip: vipOf(platform, s),
    details: {
      artists: artists.length ? artists : undefined,
      songId: str(s.Audioid ?? s.AudioID ?? s.audio_id ?? s.songid ?? s.SongID ?? s.id) || undefined,
      albumAudioId: str(s.MixSongID ?? s.AlbumAudioID ?? s.album_audio_id) || undefined,
      albumId: str(s.albumid ?? s.AlbumID ?? album.id ?? s.album_id ?? s.ALBUMID) || undefined,
      albumMid: mid || undefined,
      mediaMid: str(s.strMediaMid) || str(s.media_mid ?? obj(s.file).media_mid) || undefined,
      sizes: fileSizes(platform, s),
      hashes:
        platform === 'kugou'
          ? Object.fromEntries(
              Object.entries({
                '128k': id,
                '320k': str(s.HQFileHash ?? s.hash_320),
                flac: str(s.SQFileHash ?? s.hash_flac),
                flac24bit: str(s.ResFileHash ?? s.hash_hires),
              }).filter(([, v]) => !!v),
            )
          : undefined,
    },
    cover: secure(
      mid
        ? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + mid + '.jpg'
        : (album.picUrl ?? album.blurPicUrl ?? s.img ?? s.pic ?? s.imgurl ?? s.Image),
    ),
  })
}
function count(x: unknown) {
  const n = Number(x)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}
export function mapRecommendations(platform: Platform, response: unknown, limit = 20) {
  const box = obj(response)
  let rows: Recommendation[]
  if (platform === 'netease') {
    rows = arr(box.result).map((item) => ({
      platform,
      id: str(item.id),
      title: str(item.name) || names[platform] + '推荐歌单',
      cover: secure(item.picUrl),
      description: str(item.copywriter) || undefined,
      playCount: count(item.playCount),
      trackCount: count(item.trackCount),
    }))
  } else if (platform === 'qq') {
    rows = arr(obj(obj(obj(box.playlist).data).FeedRsp).List).map((entry) => {
      const basic = obj(obj(entry.Playlist).basic)
      const cover = obj(basic.cover)
      return {
        platform,
        id: str(basic.tid),
        title: str(basic.title) || names[platform] + '推荐歌单',
        cover: secure(cover.medium_url ?? cover.default_url),
        description:
          str(String(basic.desc ?? '').replace(/<br\s*\/?>/gi, ' ')).replace(/\s+/g, ' ').slice(0, 240) ||
          undefined,
        author: str(obj(basic.creator).nick) || undefined,
        playCount: count(basic.play_cnt),
        trackCount: count(basic.song_cnt),
      }
    })
  } else if (platform === 'kugou') {
    rows = arr(obj(obj(box.plist).list).info).map((item) => ({
      platform,
      id: str(item.specialid),
      title: str(item.specialname) || names[platform] + '推荐歌单',
      cover: secure(item.imgurl),
      description: str(item.intro).slice(0, 240) || undefined,
      author: str(item.username) || undefined,
      playCount: count(item.playcount),
      trackCount: count(item.songcount),
    }))
  } else {
    rows = arr(obj(box.data).data).map((item) => ({
      platform,
      id: str(item.id),
      title: str(item.name) || names[platform] + '推荐歌单',
      cover: secure(item.img),
      description: str(item.digest) || str(item.info) || undefined,
      author: str(item.uname) || undefined,
      playCount: count(item.listencnt),
      trackCount: count(item.total),
    }))
  }
  return rows.filter((item) => item.id && item.id !== '0').slice(0, Math.max(0, limit))
}
function mapAvailableSongs(platform: Platform, rows: unknown[]) {
  const unique = new Map<string, SongMeta>()
  for (const row of rows) {
    try {
      const song = mapTrack(platform, obj(row))
      const key = keyOf(song)
      if (song.id && song.title && !unique.has(key)) unique.set(key, song)
    } catch {
      // A single unavailable track should not hide the rest of a public list.
    }
  }
  return [...unique.values()]
}
export { mapAvailableSongs as mapDailySongs }
export function createOfficial(http: Http) {
  const text = async (url: string, signal?: AbortSignal) => {
    const res = await retry(async () => {
      const data = await http({ url, maxBytes: 8388608, timeoutMs: signal ? 4000 : 7500 }, signal)
      if (data.status >= 500) throw new Error('平台服务不可用')
      return data
    }, 2, signal)
    if (res.status !== 200) throw new Error('平台返回 HTTP ' + res.status)
    return res.body.trim()
  }
  const get = async (url: string, signal?: AbortSignal) => {
    const body = await text(url, signal)
    try {
      return obj(JSON.parse(body.replace(/^[\w.]+\s*\(([^]*)\);?$/, '$1')))
    } catch {
      throw new Error('平台响应无法解析')
    }
  }
  async function search(p: Platform, keyword: string, page: number, limit: number) {
    const q = enc(keyword)
    const urls = {
      netease:
        base + 'search/get/web?s=' + q + '&type=1&limit=' + limit + '&offset=' + (page - 1) * limit,
      qq: qq + 'soso/fcgi-bin/client_search_cp?format=json&w=' + q + '&p=' + page + '&n=' + limit,
      kugou:
        'https://songsearch.kugou.com/song_search_v2?platform=WebFilter&format=json&keyword=' +
        q +
        '&page=' +
        page +
        '&pagesize=' +
        limit,
      kuwo:
        'https://search.kuwo.cn/r.s?ft=music&rformat=json&encoding=utf8&mobi=1&client=kt&vipver=1&newver=1&all=' +
        q +
        '&pn=' +
        (page - 1) +
        '&rn=' +
        limit,
    }
    const r = await get(urls[p])
    const rows = {
      netease: obj(r.result).songs,
      qq: obj(obj(r.data).song).list,
      kugou: obj(r.data).lists,
      kuwo: r.abslist,
    }[p]
    if (!Array.isArray(rows)) throw new Error(names[p] + ' 搜索暂不可用')
    const items = arr(rows).flatMap((item) => {
      try {
        return [mapTrack(p, item)]
      } catch {
        return []
      }
    })
    if (rows.length && !items.length) throw new Error(names[p] + ' 返回了无法识别的曲目')
    // NetEase's web search only returns album picId, not a cover URL; fill
    // missing covers from the song detail API so new results carry artwork.
    if (p === 'netease' && items.some((item) => !item.cover)) {
      try {
        const extra = await neteaseDetails(items.filter((item) => !item.cover).map((item) => item.id))
        for (const item of items) {
          const detail = extra[item.id]
          if (item.cover || !detail) continue
          if (detail.cover) item.cover = detail.cover
          if (detail.sizes) item.details = { ...item.details, sizes: detail.sizes }
        }
      } catch {
        // Search stays usable when the detail request fails.
      }
    }
    return items
  }
  async function kgDetail(id: string, signal?: AbortSignal) {
    return obj((await get(kg + 'yy/index.php?r=play/getdata&hash=' + enc(id), signal)).data)
  }
  async function music(t: SongMeta, quality: Quality, signal?: AbortSignal): Promise<Stream> {
    const id = enc(t.id)
    let url: unknown,
      preview = false,
      duration: number | undefined
    switch (t.platform) {
      case 'netease': {
        const s = arr(
          (
            await get(
              base +
                'song/enhance/player/url?ids=%5B' +
                id +
                '%5D&br=' +
                (quality === '320k' ? 320000 : 128000),
              signal,
            )
          ).data,
        )[0]
        url = s?.url
        preview = !!s?.freeTrialInfo
        duration = Number(s?.time) / 1000 || undefined
        if (Number(s?.br) < 256000) quality = '128k'
        break
      }
      case 'qq': {
        const data = {
          comm: { format: 'json', ct: 24, cv: 0 },
          req: {
            module: 'vkey.GetVkeyServer',
            method: 'CgiGetVkey',
            param: {
              guid: '1000000000',
              songmid: [t.id],
              songtype: [0],
              uin: '0',
              loginflag: 0,
              platform: '20',
            },
          },
        }
        const payload = obj(
          obj(
            (
              await get(
                'https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=' + enc(JSON.stringify(data)),
                signal,
              )
            ).req,
          ).data,
        )
        const file = str(arr(payload.midurlinfo)[0]?.purl)
        if (file) {
          url = 'https://isure.stream.qqmusic.qq.com/' + file
          preview = file.startsWith('RS')
        }
        break
      }
      case 'kugou': {
        const data = await kgDetail(t.id, signal)
        url = data.play_url || data.play_backup_url
        duration = Number(data.timelength) / 1000 || undefined
        preview = Number(data.is_free_part) === 1
        break
      }
      case 'kuwo': {
        const data = await get(
          'https://www.kuwo.cn/api/v1/www/music/playUrl?mid=' + id + '&type=music&httpsStatus=1',
          signal,
        )
        url = obj(data.data).url
        break
      }
    }
    const valid = secure(url)
    if (!valid) throw new Error('平台未提供可用的公开播放地址')
    return { url: valid, preview, quality, duration }
  }
  async function lyric(t: SongMeta): Promise<Lyrics> {
    const id = enc(t.id)
    switch (t.platform) {
      case 'netease': {
        const r = await get(base + 'song/lyric?id=' + id + '&lv=-1&tv=-1&yv=-1')
        const y = str(obj(r.yrc).lyric)
        return {
          original: y || str(obj(r.lrc).lyric),
          translation: str(obj(r.tlyric).lyric),
          format: y ? 'yrc' : 'lrc',
        }
      }
      case 'qq': {
        const r = await get(
          qq + 'lyric/fcgi-bin/fcg_query_lyric_new.fcg?format=json&nobase64=1&songmid=' + id,
        )
        return { original: str(r.lyric), translation: str(r.trans), format: 'lrc' }
      }
      case 'kugou':
        return { original: str((await kgDetail(t.id)).lyrics), format: 'lrc' }
      case 'kuwo': {
        const r = await get('https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=' + id)
        const original = arr(obj(r.data).lrclist)
          .map((l) => {
            const seconds = Number(l.time)
            return (
              '[' + Math.floor(seconds / 60) + ':' + (seconds % 60).toFixed(3) + ']' + str(l.lineLyric)
            )
          })
          .join('\n')
        return { original, format: 'lrc' }
      }
    }
  }
  // Cover lookup for songs saved without artwork (older search results,
  // imported lists, etc.).
  async function cover(t: SongMeta): Promise<string> {
    if (t.cover) return t.cover
    const id = enc(t.id)
    switch (t.platform) {
      case 'netease': {
        const row = arr((await get(base + 'song/detail?ids=%5B' + id + '%5D')).songs)[0]
        return row ? (mapTrack('netease', row).cover ?? '') : ''
      }
      case 'qq': {
        const payload = {
          comm: { format: 'json', ct: 24, cv: 0 },
          req: {
            module: 'music.pf_song_detail_svr',
            method: 'get_song_detail_yqq',
            param: { song_mid: t.id },
          },
        }
        const data = await get(
          'https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=' + enc(JSON.stringify(payload)),
        )
        const mid = str(obj(obj(obj(obj(data.req).data).track_info).album).mid)
        return mid
          ? (secure('https://y.gtimg.cn/music/photo_new/T002R300x300M000' + mid + '.jpg') ?? '')
          : ''
      }
      case 'kugou':
        return secure((await kgDetail(t.id)).img) ?? ''
      case 'kuwo':
        return (
          secure(
            await text(
              'https://artistpicserver.kuwo.cn/pic.web?corp=kuwo&type=rid_pic&pictype=album&size=500&rid=' +
                id,
            ),
          ) ?? ''
        )
    }
  }
  const plugins: ISourcePlugin[] = platforms.map((p) => ({
    meta: {
      id: p,
      name: names[p],
      version: '1.0.0',
      author: 'LumeMusic',
      homepage: {
        netease: 'https://music.163.com/',
        qq: 'https://y.qq.com/',
        kugou: kg,
        kuwo: 'https://www.kuwo.cn/',
      }[p],
      supportedPlatforms: [p],
      qualities: p === 'netease' ? ['320k', '128k'] : ['128k'],
    },
    search: (keyword, platform, page, limit) =>
      platform === p ? search(p, keyword, page, limit) : Promise.resolve([]),
    getMusicUrl: music,
    getLyric: lyric,
    getPic: (t) => cover(t),
  }))
  async function kgList(path: string) {
    const html = await text(kg + path)
    const match = html.match(/(?:\bvar\s+data|global\.features)\s*=\s*(?=\[)/)
    if (!match || match.index === undefined) throw new Error('酷狗未返回公开曲目')
    const start = match.index + match[0].length
    let depth = 0,
      quoted = false
    for (let i = start; i < html.length; i++) {
      const char = html[i]
      if (quoted && char === '\\') {
        i++
        continue
      }
      if (char === '"') quoted = !quoted
      if (quoted) continue
      if (char === '[') depth++
      if (char === ']' && --depth === 0) {
        const rows = arr(JSON.parse(html.slice(start, i + 1)))
        return { title: html.match(/<title>([^_<]+)/)?.[1] ?? '酷狗音乐', rows }
      }
    }
    throw new Error('酷狗列表不完整')
  }
  // Charts only need the first page. A missing/deleted song must not trigger
  // the all-or-nothing checks used when importing an entire playlist.
  async function neteaseChart(signal?: AbortSignal): Promise<SongMeta[]> {
    const platform = 'netease'
    const limit = 30
    const chart = 'id=3778678'
    const query = chart + '&n=' + limit + '&s=0'
    const validId = (id: string) => /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))
    const readChart = async (list: Obj) => {
      const songs = new Map<string, SongMeta>()
      const add = (rows: unknown) => {
        if (!Array.isArray(rows)) return
        for (const song of mapAvailableSongs(platform, rows)) {
          if (validId(song.id)) songs.set(song.id, song)
        }
      }
      add(list.tracks)
      const ids = Array.isArray(list.trackIds)
        ? list.trackIds.map((entry: unknown) => str(obj(entry).id ?? entry)).filter(validId)
        : []
      const order = [...new Set([...ids, ...songs.keys()])]
      const missing = order.slice(0, limit).filter((id) => !songs.has(id))
      if (missing.length) {
        try {
          const details = await get(
            base + 'song/detail?ids=' + enc(JSON.stringify(missing.map(Number))),
            signal,
          )
          add(details.songs)
        } catch (error) {
          signal?.throwIfAborted()
          log('warn', 'network', '热榜缺失曲目补取失败', { platform, failed: missing.length }, error)
        }
      }
      const result = order
        .map((id) => songs.get(id))
        .filter((song): song is SongMeta => !!song)
        .slice(0, limit)
      if (!result.length) throw new Error('网易云热榜解析失败')
      return result
    }
    for (const path of ['v6/playlist/detail?', 'playlist/detail?']) {
      try {
        const data = await get(base + path + query, signal)
        return await readChart(obj(data.playlist ?? data.result ?? data))
      } catch (error) {
        signal?.throwIfAborted()
        log(
          'warn',
          'network',
          path.startsWith('v6') ? '热榜主接口不可用' : '热榜备用接口不可用',
          { platform },
          error,
        )
      }
    }
    // Use only the embedded song list on the public chart page, never page scripts.
    const html = await text('https://music.163.com/discover/toplist?' + chart, signal)
    const raw = html.match(
      /<textarea\b[^>]*\bid=["']song-list-pre-data["'][^>]*>([\s\S]*?)<\/textarea>/i,
    )?.[1]
    if (!raw) throw new Error('网易云热榜暂不可用，请稍后重试')
    try {
      const data = raw.includes('"') ? raw : raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
      const tracks: unknown = JSON.parse(data)
      return await readChart({ tracks })
    } catch {
      throw new Error('网易云热榜解析失败，请稍后重试')
    }
  }
  async function charts(p: Platform, signal?: AbortSignal) {
    switch (p) {
      case 'netease':
        return neteaseChart(signal)
      case 'qq':
        return arr(
          (
            await get(
              qq + 'v8/fcg-bin/fcg_v8_toplist_cp.fcg?topid=26&format=json&song_begin=0&song_num=30',
            )
          ).songlist,
        ).map((r) => mapTrack(p, r))
      case 'kugou':
        return (await kgList('yy/rank/home/1-8888.html')).rows.map((r) => mapTrack(p, r))
      case 'kuwo':
        return arr(
          (
            await get(
              'https://kbangserver.kuwo.cn/ksong.s?from=pc&fmt=json&type=bang&data=content&id=16&pn=0&rn=30',
            )
          ).musiclist,
        ).map((r) => mapTrack(p, r))
    }
  }
  async function recommend(p: Platform, limit = 12) {
    const n = Math.max(1, Math.min(30, Math.floor(limit)))
    const url = {
      netease: base + 'personalized/playlist?limit=' + n + '&offset=0',
      qq:
        'https://u.y.qq.com/cgi-bin/musicu.fcg?loginUin=0&hostUin=0&format=json&inCharset=utf-8&outCharset=utf-8&notice=0&platform=wk_v15.json&needNewCode=0&data=' +
        enc(
          JSON.stringify({
            comm: { cv: 1602, ct: 20 },
            playlist: {
              module: 'music.playlist.PlaylistSquare',
              method: 'GetRecommendWhole',
              param: { IsReqFeed: true, FeedReq: { From: 0, Size: n } },
            },
          }),
        ),
      kugou: 'https://m.kugou.com/plist/index?json=true',
      kuwo:
        'https://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList?loginUid=0&loginSid=0&appUid=76039576&pn=0&rn=' +
        n +
        '&order=hot',
    }[p]
    const r = await get(url)
    if (
      (p === 'netease' && Number(r.code) !== 200) ||
      (p === 'qq' && Number(r.code) !== 0) ||
      (p === 'kuwo' && Number(r.code) !== 200)
    )
      throw new Error(names[p] + ' 推荐暂不可用')
    const items = mapRecommendations(p, r, n)
    if (!items.length) throw new Error(names[p] + ' 没有返回推荐歌单')
    return items
  }
  const cache = new Map<
    string,
    { time: number; promise: Promise<{ title: string; rows: Obj[]; total: number }> }
  >()
  async function listing({ platform: p, playlistId, code }: Target) {
    const id = enc(playlistId)
    if (p === 'netease') {
      const r = obj((await get(base + 'v6/playlist/detail?id=' + id + '&n=1&s=0')).playlist)
      return { title: str(r.name), rows: arr(r.trackIds), total: Number(r.trackCount) }
    }
    if (p === 'qq') {
      const r = arr(
        (
          await get(
            qq +
              'qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=' +
              id +
              '&format=json',
          )
        ).cdlist,
      )[0]
      if (!r) throw new Error('QQ 歌单不可见')
      return {
        title: str(r.dissname),
        rows: arr(r.songlist),
        total: Number(r.songnum ?? arr(r.songlist).length),
      }
    }
    if (code) throw new Error('该酷狗码需要在酷狗中打开，请粘贴打开后的公开歌单网址')
    const r = await kgList(
      id.startsWith('gcid_') ? 'songlist/' + id + '/' : 'yy/special/single/' + id + '.html',
    )
    return { ...r, total: r.rows.length }
  }
  const reader: PlaylistReader = async (target, page, size): Promise<Page> => {
    const { platform: p, playlistId: id } = target
    const offset = (page - 1) * size
    if (p === 'kuwo') {
      const r = await get(
        'https://nplserver.kuwo.cn/pl.svc?op=getlistinfo&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.1.1.2_BCS2&newver=1&pid=' +
          enc(id) +
          '&pn=' +
          (page - 1) +
          '&rn=' +
          size,
      )
      return {
        title: str(r.title),
        total: Number(r.total),
        songs: arr(r.musiclist).map((t) => mapTrack(p, t)),
      }
    }
    const key = p + ':' + id + ':' + !!target.code
    if (cache.size > 20) cache.clear()
    if (Date.now() - (cache.get(key)?.time ?? 0) > 60000) {
      cache.set(key, {
        time: Date.now(),
        promise: listing(target).catch((e) => {
          cache.delete(key)
          throw e
        }),
      })
    }
    const data = await cache.get(key)?.promise
    if (!data || data.total !== data.rows.length) throw new Error('平台未公开完整歌单')
    const slice = data.rows.slice(offset, offset + size)
    let songs: SongMeta[]
    if (p === 'netease') {
      const ids = slice.map((s) => s.id)
      const rows = arr((await get(base + 'song/detail?ids=' + enc(JSON.stringify(ids)))).songs)
      const lookup = new Map(rows.map((r) => [r.id, r]))
      songs = ids.map((i) => mapTrack(p, lookup.get(i) ?? {}))
    } else songs = slice.map((row) => mapTrack(p, row))
    return { title: data.title, total: data.total, songs, publicOnly: p === 'kugou' }
  }
  async function playlist(platform: Platform, playlistId: string) {
    let result: Playlist | undefined
    await importPlaylist(
      { platform, playlistId },
      reader,
      async (list) => {
        result = list
      },
      () => {},
    )
    if (!result) throw new Error('歌单读取失败')
    return result
  }
  async function neteaseDetails(ids: string[]) {
    const extras: Record<string, { cover?: string; sizes?: NonNullable<SongMeta['details']>['sizes'] }> =
      {}
    const pending = [...new Set(ids.filter((id) => /^\d{1,20}$/.test(id)))].slice(0, 50)
    if (!pending.length) return extras
    const rows = arr(
      (await get(base + 'song/detail?ids=' + enc(JSON.stringify(pending.map(Number))))).songs,
    )
    for (const item of rows) {
      const id = str(item.id)
      if (!pending.includes(id)) continue
      const album = obj(item.album ?? item.al)
      const cover = secure(album.picUrl ?? album.blurPicUrl)
      const sizes = fileSizes('netease', item)
      if (cover || sizes) extras[id] = { cover, sizes }
    }
    return extras
  }
  return { plugins, reader, charts, recommend, playlist, neteaseDetails, cover }
}
