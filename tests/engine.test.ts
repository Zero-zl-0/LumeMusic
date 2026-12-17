import { describe, it, expect, vi } from 'vitest'
import { createVM } from '../src/core/source-engine/vm'
import { parseLyrics, decodeKrc } from '../src/core/lyrics'
import { zlibSync } from 'fflate'
import { metaSchema, type ISourcePlugin, type SongMeta } from '../src/core/source-engine/types'
import { scoreMatch, resolveStreams } from '../src/core/source-engine/fallback-resolver'
import { PlaylistUrlMatcher, importPlaylist } from '../src/core/playlist/importer'
import { createOfficial } from '../src/adapters/official'
const song: SongMeta = {
  title: '寻 光',
  artist: 'Echo / K',
  duration: 207,
  id: '7',
  platform: 'netease',
  album: '',
}
const plugin = (id: string, preview = false): ISourcePlugin => ({
  meta: {
    id,
    name: id,
    author: 'tests',
    version: '1.0.0',
    homepage: 'https://example.org',
    qualities: ['flac', '128k'],
    supportedPlatforms: [id === 'netease' ? 'netease' : 'qq'],
  },
  async search() {
    return [{ ...song, platform: 'qq', id: '99', duration: 205 }]
  },
  async getLyric() {
    return { original: '', format: 'lrc' }
  },
  async getPic() {
    return ''
  },
  async getMusicUrl(_, quality) {
    return { quality, preview, url: 'https://example.org/' + quality }
  },
})
describe('独立虚拟机', () => {
  const code = `module.exports={meta:{},getLyric(){},getMusicUrl(){},getPic(){},async search(){
 const {request,crypto,utils}=$glassApi
 const result=await request('https://example.org')
 return [typeof window,typeof process,typeof fetch,typeof __TAURI_INTERNALS__,typeof require,typeof WebAssembly,crypto.sha256('abc'),utils.base64Decode(utils.base64Encode(result.body))]
 }}`
  it('只通过消息收发请求，宿主全局变量不可见', async () => {
    const events: unknown[] = []
    const vm = await createVM({ code, method: 'search', args: [] }, (m) => events.push(m))
    try {
      expect(events[0]).toEqual({ kind: 'request', id: 1, value: { url: 'https://example.org' } })
      vm.reply({ id: 1, value: { body: '你好' } })
      expect(events[1]).toEqual({
        kind: 'done',
        value: [
          ...Array(6).fill('undefined'),
          'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
          '你好',
        ],
      })
    } finally {
      vm.dispose()
    }
  })
  it('拒绝不完整接口与元数据', async () => {
    expect(metaSchema.safeParse({ id: 'bad' }).success).toBe(false)
    await expect(
      createVM({ code: 'module.exports={}', method: 'meta', args: [] }, () => {}),
    ).rejects.toThrow('缺少方法')
  })
  it('打断无限循环', async () => {
    await expect(createVM({ code: 'for(;;){}', method: 'meta', args: [] }, () => {})).rejects.toThrow()
  })
})
describe('匹配和换源', () => {
  it('允许合唱和边界偏差，拒绝异名、异版与未知时长', () => {
    expect(scoreMatch(song, { ...song, title: '寻光', artist: 'Echo', duration: 210 })).toBeGreaterThan(
      0.82,
    )
    for (const other of [
      { artist: 'Kite' },
      { duration: 211 },
      { duration: 0 },
      { title: '寻光 (Live)' },
    ])
      expect(scoreMatch(song, { ...song, ...other })).toBe(0)
  })
  it('先换完整音频，解码失败后继续降级，最后才试播', async () => {
    const results = []
    for await (const data of resolveStreams(song, [plugin('netease', true), plugin('qq')], 'flac'))
      results.push([data.source.meta.id, data.stream.quality])
    expect(results).toEqual([
      ['qq', 'flac'],
      ['qq', '128k'],
      ['netease', 'flac'],
    ])
  })
  it('跳过抛出错误的音源', async () => {
    const broken = plugin('netease')
    broken.getMusicUrl = async () => {
      throw Error('暂不可用')
    }
    const item = await resolveStreams(song, [broken, plugin('qq')], '128k').next()
    expect(item.value?.source.meta.id).toBe('qq')
  })
})
describe('歌单', () => {
  it.each([
    ['◆◇复制口令 https://music.163.com/#/playlist?id=12345&userid=999 ~', 'netease', '12345'],
    ['https://y.qq.com/n/ryqq/playlist/7011264340', 'qq', '7011264340'],
    ['酷狗 https://www.kugou.com/yy/special/single/7074327.html', 'kugou', '7074327'],
    ['https://m.kugou.com/songlist/gcid_3zk5pusxz6z019/?src=abc', 'kugou', 'gcid_3zk5pusxz6z019'],
    ['【酷狗码：123456】', 'kugou', '123456'],
    ['http://www.kuwo.cn/playlist_detail/12990', 'kuwo', '12990'],
    ['１２３４５', 'netease', '12345'],
  ])('解析 %s', async (input, platform, playlistId) => {
    expect(await PlaylistUrlMatcher.parse(input)).toMatchObject({ platform, playlistId })
  })
  it('通过代理展开分享链接并排除伪装域名和歌曲链接', async () => {
    expect(
      await PlaylistUrlMatcher.parse(
        'https://c.y.qq.com/base/fcgi-bin/u?__=Abcd',
        'qq',
        async () => 'https://y.qq.com/n/ryqq/playlist/678',
      ),
    ).toEqual({ platform: 'qq', playlistId: '678' })
    await expect(
      PlaylistUrlMatcher.parse('https://music.163.com.invalid/playlist?id=1'),
    ).rejects.toThrow()
    await expect(PlaylistUrlMatcher.parse('https://music.163.com/song?id=123')).rejects.toThrow()
  })
  it('1000+ 首并发分页限流、有序去重、重试及单次保存', async () => {
    const all = Array.from({ length: 1034 }, (_, i) => ({ ...song, id: String(i) }))
    all.push(all[0])
    const progress: number[] = []
    const save = vi.fn()
    let active = 0,
      max = 0,
      fail = true
    const list = await importPlaylist(
      { platform: 'netease', playlistId: '345' },
      async (_, n, size) => {
        if (n === 6 && fail) {
          fail = false
          throw Error('断线')
        }
        active++
        max = Math.max(max, active)
        await new Promise((resolve) => setTimeout(resolve, n % 3))
        active--
        return { title: '测试', songs: all.slice((n - 1) * size, n * size), total: all.length }
      },
      save,
      (v) => progress.push(v),
    )
    expect(max).toBe(4)
    expect(save).toHaveBeenCalledTimes(1)
    expect(list.tracks).toEqual(all.slice(0, 1034))
    expect(progress.at(-1)).toBe(100)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
  })
  it('缺页失败不写库', async () => {
    const save = vi.fn()
    await expect(
      importPlaylist(
        { platform: 'netease', playlistId: '1' },
        async () => ({ title: '', songs: [], total: 1 }),
        save,
        () => {},
      ),
    ).rejects.toThrow('不完整')
    expect(save).not.toHaveBeenCalled()
  })
})
describe('歌词与适配器', () => {
  it('解析多时间戳、偏移、翻译和单词', () => {
    const lines = parseLyrics({
      format: 'lrc',
      original: '[offset:100]\n[00:01.10][00:02.10]Hello',
      translation: '[00:01]你好',
    })
    expect(lines[0]).toMatchObject({ start: 1000, end: 2000, translation: '你好' })
    expect(
      parseLyrics({ format: 'yrc', original: '[3000,870](3000,430,0)寻(3430,440,0)光' })[0].words[1].end,
    ).toBe(3870)
  })
  it('解压二进制 KRC 并使用行内偏移', async () => {
    const key = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]
    const bytes = zlibSync(new TextEncoder().encode('[6000,1000]<100,500,0>光'))
    const data = new Uint8Array([107, 114, 99, 49, ...bytes.map((n, i) => n ^ key[i % 16])])
    const original = await decodeKrc(data)
    expect(parseLyrics({ original, format: 'krc' })[0].words[0]).toMatchObject({
      text: '光',
      start: 6100,
      end: 6600,
    })
  })
  it('统一四种搜索响应', async () => {
    const bodies = [
      { result: { songs: [{ id: 1, name: '光', duration: 60000, artists: [{ name: '乐' }] }] } },
      {
        data: {
          song: { list: [{ songmid: 'a', songname: '光', interval: 60, singer: [{ name: '乐' }] }] },
        },
      },
      { data: { lists: [{ FileHash: 'b', SongName: '光', SingerName: '乐', Duration: 60 }] } },
      { abslist: [{ MUSICRID: 'MUSIC_2', NAME: '光', ARTIST: '乐', DURATION: '60' }] },
    ]
    const { plugins } = createOfficial(async ({ url }) => ({
      url,
      status: 200,
      // NetEase search results without a cover also request song details.
      body: JSON.stringify(url.includes('song/detail') ? { songs: [] } : bodies.shift()),
      headers: {},
      binary: false,
    }))
    for (const s of plugins)
      expect((await s.search('光', s.meta.supportedPlatforms[0], 1, 1))[0]).toMatchObject({
        title: '光',
        artist: '乐',
        duration: 60,
      })
  })
})
