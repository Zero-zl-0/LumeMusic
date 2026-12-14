import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'
import { mapTrack, vipOf } from '../src/adapters/official'
import { createVM } from '../src/core/source-engine/vm'
import { lxQuality, musicInfo } from '../src/core/source-engine/lx'
import {
  lxMetaSchema,
  type ISourcePlugin,
  type SongMeta,
  type Track,
} from '../src/core/source-engine/types'
import { resolveStreams } from '../src/core/source-engine/fallback-resolver'
import { appendUnique, exportPlan } from '../src/core/playlist/mixed'
const song: SongMeta = {
  title: '凌晨',
  artist: 'A',
  platform: 'netease',
  id: '632',
  duration: 170,
  album: '风',
}
const qq = { ...song, platform: 'qq' as const }
describe('混合歌单', () => {
  it('跨源同 ID 保留、同源去重、导出不修改原歌单', () => {
    const mix = appendUnique({ id: 'mix:0', title: '混合', tracks: [qq] }, [
      song,
      song,
      { ...song, platform: 'local' },
      { ...song, platform: 'studio' },
    ])
    expect(mix.tracks.length).toBe(4)
    const out = exportPlan(mix.tracks, 'netease')
    expect(out.eligible).toEqual([song])
    expect(out.skipped.map((x) => x.reason)).toEqual(['QQ 音乐', '本地音乐', 'LumeMusic'])
    expect(exportPlan(mix.tracks, 'qq').eligible).toEqual([qq])
    expect(exportPlan(mix.tracks, 'kuwo').eligible).toEqual([])
    expect(mix.tracks.length).toBe(4)
  })
  it('文本逐行导出，去掉名称中的换行', () => {
    const tracks: Track[] = [{ ...song, title: '一\n二' }, qq, { ...song, id: '3' }, song]
    const result = exportPlan(tracks, 'netease')
    expect(result.text).toBe('一 二 - A\r\n凌晨 - A')
    expect(result.skipped.length).toBe(2)
  })
})
describe('VIP 只使用收听字段', () => {
  it('区分收听、数字专辑、下载和限免', () => {
    expect(vipOf('netease', { fee: 1 })).toBe(true)
    for (const fee of [0, 4, 8]) expect(vipOf('netease', { fee })).toBe(false)
    expect(vipOf('qq', { pay: { payplay: 1 } })).toBe(true)
    expect(vipOf('qq', { pay: { payplay: 0, paydownload: 1 } })).toBe(false)
    expect(vipOf('kugou', { Privilege: 10 })).toBe(true)
    expect(vipOf('kugou', { HQPrivilege: 10 })).toBeUndefined()
    expect(vipOf('kuwo', { payInfo: { feeType: { vip: '1' }, play: '1111' } })).toBe(true)
    expect(vipOf('kuwo', { payInfo: { feeType: { vip: '1' }, play: '1111', limitfree: 1 } })).toBe(false)
  })
})
describe('LX Music 事件适配', () => {
  it('QQ 区分歌曲、媒体和专辑 mid，并按音质提供文件大小', () => {
    const legacy = mapTrack('qq', {
      songid: 1,
      songmid: 'song',
      songname: '歌曲',
      media_mid: 'media',
      albumid: 123,
      albummid: 'album',
      size128: 2097152,
      size320: 0,
      sizeflac: 0,
      pay: { payplay: 1 },
    })
    expect(legacy.vip).toBe(true)
    expect(musicInfo(legacy)).toMatchObject({
      songmid: 'song',
      strMediaMid: 'media',
      albumId: 'album',
      types: [{ type: '128k', size: '2.00MB' }],
      typeUrl: {},
    })
    const newer = mapTrack('qq', {
      mid: 'song',
      title: '歌曲',
      name: '另一个名字',
      album: { mid: 'album' },
      file: { media_mid: 'm', size_hires: 10485760 },
    })
    expect(musicInfo(newer)).toMatchObject({
      name: '歌曲',
      strMediaMid: 'm',
      _types: { flac24bit: { size: '10.00MB' } },
    })
  })
  it('酷我只从 N_MINFO 读取支持的音质，保留试听和会员标记的区别', () => {
    const song = mapTrack('kuwo', {
      MUSICRID: 'MUSIC_12',
      SONGNAME: '光',
      N_MINFO:
        'level:ff,bitrate:2000,format:flac,size:29.6Mb;level:p,bitrate:192,format:ogg,size:6.15Mb;level:h,bitrate:128,format:mp3,size:3.99Mb',
      payInfo: { feeType: { vip: 1 }, listen_fragment: '1' },
    })
    expect(song.vip).toBe(true)
    expect(song.preview).toBeUndefined()
    expect(musicInfo(song)).toMatchObject({
      source: 'kw',
      songmid: '12',
      types: [
        { type: '128k', size: '3.99MB' },
        { type: 'flac', size: '29.6MB' },
      ],
    })
  })
  it('曲目包含 VIP 标记时仍向脚本传完整参数，并兼容省略音质的对象响应', async () => {
    const code = `
      const {send,on}=globalThis.lx
      on('request',({action,info,source})=>{
        if(action!=='musicUrl'||source!=='wy'||info.musicInfo._types.flac24bit.size!=='7.00MB') throw Error('缺少音质')
        return {url:'https://example.org/music.flac'}
      })
      send('inited',{sources:{wy:{type:'music',actions:['musicUrl'],qualitys:['flac24bit']}}})
    `
    const events: unknown[] = []
    const track = mapTrack('netease', { id: 1, name: '歌', fee: 1, hrMusic: { size: 7340032 } })
    const vm = await createVM(
      { code, method: 'getMusicUrl', args: [musicInfo(track), lxQuality('hires')] },
      (m) => events.push(m),
    )
    try {
      expect(events).toEqual([
        { kind: 'done', value: { url: 'https://example.org/music.flac', quality: 'hires' } },
      ])
    } finally {
      vm.dispose()
    }
  })
  const script = `/**
 * @name Author test
 * @version v3
 * @author Examples
 */
 const {on,send,EVENT_NAMES,request,utils}=window.lx
 if(window.__TAURI__||window.document||typeof fetch!=='undefined')throw Error('越界')
 on(EVENT_NAMES.request,({source,action,info})=>new Promise((resolve,reject)=>{
 const id=info.musicInfo.songmid
 request('https://example.org/'+source+'/'+action+'/'+info.type+'/'+id,{method:'post',form:{song:id}},(error,resp,body)=>{
 if(error)return reject(error)
 if(resp.statusCode!==200||body.url!==resp.body.url)throw Error('错误响应')
 resolve(body.url)
 })
 }))
 send(EVENT_NAMES.inited,{sources:{wy:{type:'music',actions:['musicUrl'],qualitys:['128k','flac24bit']},tx:{type:'music',actions:['musicUrl'],qualitys:['320k']}}})
 `
  it('旧版 window.lx 仅提供协议，声明的音质按平台分开', async () => {
    const msgs: unknown[] = []
    const vm = await createVM({ code: script, method: 'meta', args: [] }, (msg) => msgs.push(msg))
    vm.dispose()
    const event = msgs[0] as { value: unknown }
    const meta = lxMetaSchema.parse(event.value)
    expect(meta.abilities).toEqual({ netease: ['128k', 'hires'], qq: ['320k'] })
    expect(meta.version).toBe('v3')
  })
  it('实际向 QuickJS 分发事件并处理网络回调', async () => {
    const msgs: unknown[] = []
    const vm = await createVM(
      { code: script, method: 'getMusicUrl', args: [musicInfo(song), lxQuality('hires')] },
      (msg) => msgs.push(msg),
    )
    try {
      expect(msgs[0]).toMatchObject({
        kind: 'request',
        value: {
          url: 'https://example.org/wy/musicUrl/flac24bit/632',
          method: 'POST',
          body: 'song=632',
        },
      })
      vm.reply({ id: 1, value: { status: 200, body: '{"url":"https://example.org/stream.mp3"}' } })
      expect(msgs[1]).toEqual({ kind: 'done', value: 'https://example.org/stream.mp3' })
    } finally {
      vm.dispose()
    }
  })
  it('globalThis.lx 示例脚本能校验，禁止空声明', async () => {
    const output: unknown[] = []
    const inspect = async (code: string) => {
      const vm = await createVM({ code, method: 'meta', args: [] }, (m) => output.push(m))
      vm.dispose()
    }
    await inspect(readFileSync('examples/lx-diagnostic.js', 'utf8'))
    expect(output[0]).toMatchObject({
      kind: 'done',
      value: { protocol: 'lx', name: 'LumeMusic LX 自检' },
    })
    await inspect('window.lx.send("inited",{sources:{}})')
    expect(output[1]).toMatchObject({ kind: 'error' })
  })
  it('支持异步初始化并能取消定时器', async () => {
    const code = `const {on,send,EVENT_NAMES}=globalThis.lx
   clearTimeout(setTimeout(()=>{throw Error('定时器未取消')},0))
   setTimeout(()=>{on(EVENT_NAMES.request,async()=> 'https://example.org/file')
   send('inited',{sources:{kw:{type:'music',actions:['musicUrl'],qualitys:['320k']}}})},2)`
    const output: unknown[] = []
    const vm = await createVM({ code, method: 'meta', args: [] }, (m) => output.push(m))
    try {
      await vi.waitFor(() =>
        expect(output[0]).toMatchObject({ kind: 'done', value: { supportedPlatforms: ['kuwo'] } }),
      )
    } finally {
      vm.dispose()
    }
  })
  it('传递 QQ 的 mid 和数字 ID 及酷狗音质 hash', () => {
    const tx = mapTrack('qq', {
      songmid: 'abc',
      songid: 123,
      songname: '标题',
      interval: 200,
      singer: [{ name: 'A' }],
    })
    expect(musicInfo(tx)).toMatchObject({
      songmid: 'abc',
      songId: '123',
      source: 'tx',
      interval: '03:20',
    })
    const kg = mapTrack('kugou', {
      Audioid: 987,
      MixSongID: 12345,
      FileHash: 'AAA',
      HQFileHash: 'BBB',
      ResFileHash: 'CCC',
      SongName: '歌',
      SingerName: 'B',
      Duration: 184,
    })
    expect(kg.id).toBe('AAA')
    expect(musicInfo(kg)).toMatchObject({
      songmid: '987',
      hash: 'AAA',
      albumAudioId: '12345',
      _interval: 184,
      _types: { '320k': { hash: 'BBB' }, flac24bit: { hash: 'CCC' } },
    })
    expect(musicInfo({ ...kg, details: undefined }).songmid).toBe('AAA')
  })
  it('选曲时直接分发给解析脚本，不假定它有独立搜索能力', async () => {
    const lx: ISourcePlugin = {
      meta: {
        id: 'lx.demo',
        author: 'A',
        version: '1',
        homepage: '',
        name: 'LX',
        protocol: 'lx',
        supportedPlatforms: ['netease'],
        qualities: ['hires', '320k'],
        abilities: { netease: ['320k'] },
      },
      search: vi.fn(async () => []),
      getMusicUrl: vi.fn(async (_song, quality) => ({ url: 'https://example.org/stream', quality })),
      getLyric: async () => ({ original: '', format: 'lrc' }),
      getPic: async () => '',
    }
    const out = await resolveStreams(song, [lx]).next()
    expect(out.value?.stream.quality).toBe('320k')
    expect(lx.search).not.toHaveBeenCalled()
    expect(lx.getMusicUrl).toHaveBeenCalledOnce()
  })
})

describe('官方网页歌单识别', () => {
  const script = readFileSync('src-tauri/src/library.js', 'utf8')
  function scan(url: string, links: string[]) {
    const location = new URL(url)
    const document = {
      location,
      getElementById: () => null,
      querySelectorAll: () =>
        links.map((href) => ({
          getClientRects: () => (href === 'hidden' ? [] : [{}]),
          getAttribute: (name: string) => (name === 'href' ? href : null),
        })),
    }
    return runInNewContext(script, { document, location, URL }) as string[]
  }
  it('仅从个人音乐页读取同站歌单 ID，排除广告链接与重复项', () => {
    expect(
      scan('https://y.qq.com/n/ryqq/profile', [
        '/n/ryqq/playlist/32',
        '/n/ryqq/playlist/32',
        'https://example.org/playlist/34',
        '/n/ryqq/songDetail/88',
      ]),
    ).toEqual(['32'])
    expect(scan('https://y.qq.com/', ['/n/ryqq/playlist/32'])).toEqual([])
    expect(scan('https://music.163.com/#/my/m/music/playlist', ['#/playlist?id=99'])).toEqual(['99'])
    expect(scan('https://www.kuwo.cn/my', ['/playlist_detail/762'])).toEqual(['762'])
    expect(scan('https://www.kugou.com/mymusic', ['/special/single/23.html'])).toEqual(['23'])
  })
})
