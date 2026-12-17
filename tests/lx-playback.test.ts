import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveStreams } from '../src/core/source-engine/fallback-resolver'
import { musicInfo } from '../src/core/source-engine/lx'
import { createVM } from '../src/core/source-engine/vm'
import { Sandbox } from '../src/core/source-engine/sandbox'
import {
  platforms,
  type ISourcePlugin,
  type SongMeta,
  type Platform,
  type Quality,
} from '../src/core/source-engine/types'

function song(platform: Platform): SongMeta {
  return { title: '试音', artist: '合奏', platform, id: '8', duration: 192, album: '样例' }
}
function source(
  platform: Platform,
  isLX = false,
  qualities: Quality[] = ['320k', '128k'],
): ISourcePlugin {
  const id = isLX ? 'lx.test' : platform
  return {
    meta: {
      name: id,
      author: 'Example',
      id,
      version: '1.0.0',
      homepage: 'https://example.org',
      supportedPlatforms: [platform],
      qualities,
      ...(isLX ? { protocol: 'lx', abilities: { [platform]: qualities } } : {}),
    },
    search: vi.fn(async () => [song(platform)]),
    getMusicUrl: vi.fn(async (_song, quality) => ({
      url: 'https://example.org/' + id + '/' + quality,
      quality,
    })),
    getPic: async () => '',
    getLyric: async () => ({ format: 'lrc', original: '' }),
  }
}
afterEach(() => vi.useRealTimers())
describe('LX 播放优先级', () => {
  it('并发解析超额只拒绝额外请求，已发出的可用结果仍能返回', async () => {
    const rejected: number[] = []
    class FakeWorker {
      onmessage?: (event: MessageEvent<unknown>) => void
      send(data: unknown) {
        this.onmessage?.(new MessageEvent('message', { data }))
      }
      postMessage(msg: { method?: string; id: number; error?: string }) {
        if (msg.method === 'getMusicUrl') {
          for (let id = 1; id <= 10; id++)
            this.send({ kind: 'request', id, value: { url: 'https://example.org/' + id } })
        } else if (msg.error) rejected.push(msg.id)
        else if (msg.id === 2) this.send({ kind: 'done', value: 'https://example.org/song' })
      }
      terminate() {
        this.onmessage = undefined
      }
    }
    vi.stubGlobal('Worker', FakeWorker)
    try {
      const http = vi.fn(async () => ({
        url: 'https://example.org/',
        status: 200,
        headers: {},
        binary: false,
        body: '',
      }))
      const lx = new Sandbox(http).bind({
        code: 'globalThis.lx',
        meta: source('qq', true).meta,
        hash: 'test',
      })
      const stream = await lx.getMusicUrl(song('qq'), '128k')
      expect(stream.url).toBe('https://example.org/song')
      expect(http).toHaveBeenCalledTimes(8)
      expect(rejected).toEqual([9, 10])
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it.each(platforms)('%s 优先低码率 LX，消费下一条时才访问平台', async (p) => {
    const lx = source(p, true, ['128k']),
      official = source(p)
    const sequence = resolveStreams(song(p), [official, lx], 'hires', undefined, false)
    const first = await sequence.next()
    expect(first.value?.source).toBe(lx)
    expect(first.value?.stream.quality).toBe('128k')
    expect(official.getMusicUrl).not.toHaveBeenCalled()
    // The audio layer advances the iterator on a rejected URL or a failed decoder.
    expect((await sequence.next()).value?.source).toBe(official)
    expect(official.search).not.toHaveBeenCalled()
  })
  it('首选音源响应慢时启用同档备选，播放成功后终止慢请求', async () => {
    vi.useFakeTimers()
    const slow = source('qq', true)
    const fast = source('qq', true)
    let stopped = false
    slow.getMusicUrl = (_, __, signal) => new Promise((_,reject) =>
      signal?.addEventListener('abort',() => {stopped=true;reject(signal.reason)}))
    const seq = resolveStreams(song('qq'), [slow,fast])
    const first = seq.next()
    await vi.advanceTimersByTimeAsync(159)
    expect(fast.getMusicUrl).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const result = await first
    expect(result.value?.source).toBe(fast)
    expect(result.value?.stream.quality).toBe('320k')
    await seq.return(undefined)
    expect(stopped).toBe(true)
  })
  it('首选音源快速成功时不启动其他音源，主动换档优先于缺失的曲库信息', async () => {
    const first = source('qq', true, ['flac','320k','128k'])
    const second = source('qq', true)
    const track = { ...song('qq'), details:{sizes:{ '128k':'2MB' }} }
    const seq = resolveStreams(track,[first,second],'320k')
    expect((await seq.next()).value?.stream.quality).toBe('320k')
    expect(second.getMusicUrl).not.toHaveBeenCalled()
    await seq.return(undefined)
  })
  it('VIP-only 开启时普通歌曲直接使用平台公开音源，不启动 LX', async () => {
    const lx = source('qq', true),
      official = source('qq')
    const first = await resolveStreams(song('qq'), [official, lx], 'hires', undefined, false, {
      lxVipOnly: true,
    }).next()
    expect(first.value?.source).toBe(official)
    expect(official.getMusicUrl).toHaveBeenCalledTimes(1)
    expect(lx.getMusicUrl).not.toHaveBeenCalled()
  })
  it('VIP-only 开启时 VIP 歌曲仍优先使用 LX', async () => {
    const track = { ...song('qq'), vip: true }
    const lx = source('qq', true),
      official = source('qq')
    const first = await resolveStreams(track, [official, lx], 'hires', undefined, false, {
      lxVipOnly: true,
    }).next()
    expect(first.value?.source).toBe(lx)
    expect(official.getMusicUrl).not.toHaveBeenCalled()
  })
  it('VIP-only 开启时缺少 VIP 标记的旧曲目先走官方，失败后回退 LX', async () => {
    const order: string[] = []
    const lx = source('qq', true),
      official = source('qq')
    official.getMusicUrl = vi.fn(async () => {
      order.push('official')
      throw Error('平台未提供可用的公开播放地址')
    })
    lx.getMusicUrl = vi.fn(async (_song, quality) => {
      order.push('lx')
      return { url: 'https://example.org/lx', quality }
    })
    const first = await resolveStreams(song('qq'), [official, lx], '320k', undefined, false, {
      lxVipOnly: true,
    }).next()
    expect(order[0]).toBe('official')
    expect(order).toContain('lx')
    expect(first.value?.source).toBe(lx)
  })
  it('VIP-only 开启时显式非 VIP 曲目官方失败也不回退 LX', async () => {
    const lx = source('qq', true),
      official = source('qq')
    official.getMusicUrl = vi.fn(async () => {
      throw Error('平台未提供可用的公开播放地址')
    })
    const seq = resolveStreams(
      { ...song('qq'), vip: false },
      [official, lx],
      '320k',
      undefined,
      false,
      { lxVipOnly: true },
    )
    expect((await seq.next()).done).toBe(true)
    expect(official.getMusicUrl).toHaveBeenCalled()
    expect(lx.getMusicUrl).not.toHaveBeenCalled()
  })
  it('显式仅用 LX 时 VIP-only 不会阻止普通歌曲使用 LX', async () => {
    const lx = source('qq', true),
      official = source('qq')
    const first = await resolveStreams(song('qq'), [official, lx], 'hires', undefined, false, {
      lxOnly: true,
      lxVipOnly: true,
    }).next()
    expect(first.value?.source).toBe(lx)
  })
  it('VIP-only 关闭时普通歌曲仍优先尝试 LX', async () => {
    const lx = source('qq', true),
      official = source('qq')
    const first = await resolveStreams(song('qq'), [official, lx], 'hires', undefined, false, {
      lxVipOnly: false,
    }).next()
    expect(first.value?.source).toBe(lx)
  })
  it.each(platforms)('%s VIP 曲目先试曲库标注的音质，失败可尝试未列出的格式', async (p) => {
    const track = { ...song(p), vip: true, details: { sizes: { '128k': '3.6MB' } } }
    const lx = source(p, true),
      builtin = source(p)
    const sequence = resolveStreams(track, [builtin, lx], 'hires', undefined, false, { lxOnly: true })
    expect((await sequence.next()).value?.stream.quality).toBe('128k')
    expect((await sequence.next()).value?.stream.quality).toBe('320k')
    expect((await sequence.next()).done).toBe(true)
    expect(builtin.getMusicUrl).not.toHaveBeenCalled()
  })
  it('跳过不支持的 LX，解析失败或仅有短试听则回原平台', async () => {
    const lx = source('qq', true),
      other = source('kuwo', true),
      official = source('qq')
    lx.getMusicUrl = vi.fn(async (_, quality) => {
      if (quality === '320k') throw Error('解析失败')
      return { url: 'https://example.org/preview', duration: 30, quality }
    })
    const seq = resolveStreams(song('qq'), [official, other, lx], '320k', undefined, false)
    expect((await seq.next()).value?.source).toBe(official)
    expect(other.getMusicUrl).not.toHaveBeenCalled()
    expect(lx.getMusicUrl).toHaveBeenCalledTimes(2)
    expect((await seq.next()).value?.source).toBe(official)
    expect((await seq.next()).value?.stream.preview).toBe(true)
  })
  it('原歌曲不可用时，匹配到的第二个平台也先交给对应 LX', async () => {
    const lx = source('qq', true),
      official = source('qq')
    const first = await resolveStreams(song('netease'), [official, lx]).next()
    expect(first.value?.source).toBe(lx)
    expect(official.search).toHaveBeenCalledOnce()
    expect(official.getMusicUrl).not.toHaveBeenCalled()
  })
  it('卡住的 LX 共用时间上限并终止工作线程，再回退到原平台', async () => {
    vi.useFakeTimers()
    const lx = source('qq', true, ['hires', 'flac', '320k', '128k']),
      official = source('qq')
    let cancelled = 0
    lx.getMusicUrl = (_, __, signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            cancelled++
            reject(Error('取消'))
          },
          { once: true },
        )
      })
    const first = resolveStreams(song('qq'), [official, lx]).next()
    await vi.advanceTimersByTimeAsync(11999)
    expect(official.getMusicUrl).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect((await first).value?.source).toBe(official)
    expect(cancelled).toBe(2)
  })
  it('用户切歌时取消正在执行的 LX，不再请求原平台', async () => {
    const lx = source('qq', true),
      official = source('qq'),
      cancel = new AbortController()
    lx.getMusicUrl = (_, __, signal) =>
      new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
    const first = resolveStreams(song('qq'), [official, lx], '320k', cancel.signal).next()
    cancel.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect(official.getMusicUrl).not.toHaveBeenCalled()
  })
  it('第一个媒体地址超时后还能降级解析，媒体额外等待时间只补偿一次', async () => {
    vi.useFakeTimers()
    const lx = source('kugou', true, ['flac', '320k', '128k'])
    const stream = resolveStreams(song('kugou'), [lx], 'hires', undefined, false, { lxOnly: true })
    expect((await stream.next()).value?.stream.quality).toBe('flac')
    await vi.advanceTimersByTimeAsync(16000)
    expect((await stream.next()).value?.stream.quality).toBe('320k')
    await vi.advanceTimersByTimeAsync(16000)
    expect((await stream.next()).done).toBe(true)
    expect(lx.getMusicUrl).toHaveBeenCalledTimes(2)
  })
  it('仅用 LX 时慢速无损接口也会给可用的 128k 留出时间', async () => {
    vi.useFakeTimers()
    const lx = source('qq', true, ['hires', 'flac', '320k', '128k'])
    lx.getMusicUrl = vi.fn(async (_, q, signal) => {
      if (q === '128k') return { url: 'https://example.org/low', quality: q }
      return new Promise<never>((_, reject) =>
        signal?.addEventListener('abort', () => reject(Error('取消'))),
      )
    })
    const first = resolveStreams(song('qq'), [lx], 'hires', undefined, false, { lxOnly: true }).next()
    await vi.advanceTimersByTimeAsync(9000)
    expect((await first).value?.stream.quality).toBe('128k')
    expect(lx.getMusicUrl).toHaveBeenCalledTimes(4)
  })
  it('Base64 还原包含零字节的完整二进制串并保留 UTF-8 文本', async () => {
    const code = String.raw`
    const {on,send,utils:{buffer}}=globalThis.lx
    const raw='x'.repeat(367)+'\0\xff'+'y'.repeat(19922)
    const bytes=atob(btoa(raw))
    if(bytes!==raw||bytes.length!==20291) throw Error('二进制串被截断')
    const name='洛雪\0音乐'
    if(buffer.bufToString(buffer.from(name))!==name) throw Error('文本被截断')
    on('request',async()=>'https://example.org/test.mp3')
    send('inited',{sources:{wy:{type:'music',actions:['musicUrl'],qualitys:['128k']}}})
    `
    const output: unknown[] = []
    const vm = await createVM({ code, method: 'meta', args: [] }, (m) => output.push(m))
    try {
      expect(output[0]).toMatchObject({ kind: 'done', value: { protocol: 'lx' } })
    } finally {
      vm.dispose()
    }
  })
  it('LX 请求与播放地址使用 HTTPS，回调能处理首个接口报错', async () => {
    const code = `
   const {request,on,send}=globalThis.lx
   on('request',()=>new Promise((resolve,reject)=>{
     request('http://example.org/one',{},err=>{
       if(!err)return reject(Error('应当失败'))
       request('http://example.org/two',{},(err,_,data)=>err?reject(err):resolve(data.url))
     })
   }))
   send('inited',{sources:{wy:{type:'music',actions:['musicUrl'],qualitys:['128k']}}})
   `
    const messages: unknown[] = []
    const vm = await createVM(
      { code, method: 'getMusicUrl', args: [musicInfo(song('netease')), '128k'] },
      (m) => messages.push(m),
    )
    try {
      expect(messages[0]).toMatchObject({ kind: 'request', value: { url: 'https://example.org/one' } })
      vm.reply({ id: 1, error: '暂不可用' })
      expect(messages[1]).toMatchObject({ kind: 'request', value: { url: 'https://example.org/two' } })
      vm.reply({ id: 2, value: { status: 200, body: '{"url":"http://example.org/audio"}' } })
      expect(messages[2]).toEqual({ kind: 'done', value: 'https://example.org/audio' })
    } finally {
      vm.dispose()
    }
  })
})
