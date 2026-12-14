import { describe, expect, it, vi } from 'vitest'
import { download, downloadLevels, type SaveAudio, type DownloadRequest } from '../src/core/downloads'
import {
  qualities,
  platforms,
  type SongMeta,
  type ISourcePlugin,
  type Quality,
  type Stream,
} from '../src/core/source-engine/types'

const song: SongMeta = {
  title: '样本',
  artist: '合奏',
  id: 'T1',
  album: '样本辑',
  platform: 'qq',
  duration: 200,
}
const request: DownloadRequest = { id: 'job', song, quality: '320k' }
const file = { filename: 'track.mp3', bytes: 8_000_000, format: 'MP3 320 kbps', duration: 200 }
const makeSource = (id: string, overrides: Partial<Stream> = {}): ISourcePlugin => ({
  meta: {
    id,
    name: id,
    version: '1.0.0',
    homepage: 'https://example.org',
    author: 'Test',
    supportedPlatforms: [...platforms],
    qualities: [...qualities],
    protocol: 'lx',
    abilities: { qq: [...qualities], kugou: ['flac'], kuwo: ['128k'] },
  },
  search: vi.fn(async () => [song]),
  getMusicUrl: vi.fn(async (_song: SongMeta, quality: Quality) => ({
    url: 'https://example.org/' + id,
    quality,
    ...overrides,
  })),
  getPic: async () => '',
  getLyric: async () => ({ format: 'lrc', original: '' }),
})
const run = (
  sources: ISourcePlugin[],
  save: SaveAudio,
  req = request,
  signal = new AbortController().signal,
) => download(req, () => sources, save, signal, vi.fn())
describe('LX 下载', () => {
  it.each(qualities)('VIP 和普通曲目均只按所选 %s 档请求原平台', async (quality) => {
    for (const vip of [true, false]) {
      const source = makeSource('lx.one')
      const track = { ...song, vip }
      const save = vi.fn(async () => file)
      const result = await run([source], save, { ...request, song: track, quality })
      expect(source.getMusicUrl).toHaveBeenCalledWith(track, quality, expect.anything())
      expect(source.search).not.toHaveBeenCalled()
      expect(result.source).toBe(source.meta.name)
      expect(save).toHaveBeenCalledTimes(1)
    }
  })
  it('跳过内置源、非 LX 脚本和未声明此平台档位的脚本', async () => {
    const other = makeSource('regular')
    delete other.meta.protocol
    const only = makeSource('lx.one')
    expect(downloadLevels('kuwo', [other.meta, only.meta])).toEqual(['128k'])
    expect(downloadLevels('netease', [other.meta, only.meta])).toEqual([])
    const save = vi.fn(async () => file)
    await expect(
      run([other, only], save, { ...request, song: { ...song, platform: 'kugou' } }),
    ).rejects.toThrow('启用')
    expect(save).not.toHaveBeenCalled()
    expect(other.getMusicUrl).not.toHaveBeenCalled()
    expect(only.getMusicUrl).not.toHaveBeenCalled()
  })
  it('拒绝试听、禁止下载、档位不符和不安全的链接', async () => {
    const save = vi.fn(async () => file)
    const streams: Partial<Stream>[] = [
      { preview: true },
      { duration: 30 },
      { downloadable: false },
      { quality: '128k' },
      { url: 'file:///x' },
    ]
    await expect(
      run(
        streams.map((stream, i) => makeSource('src' + i, stream)),
        save,
      ),
    ).rejects.toThrow('试听')
    expect(save).not.toHaveBeenCalled()
  })
  it('无效文件会切换至同平台同档位的下一洛雪脚本', async () => {
    const save = vi.fn(async () => file).mockRejectedValueOnce(new Error('音频解码失败'))
    const second = makeSource('lx.two')
    const result = await run([makeSource('lx.one'), second], save)
    expect(result.source).toBe('lx.two')
    expect(save).toHaveBeenCalledTimes(2)
    expect(second.getMusicUrl).toHaveBeenCalledWith(song, '320k', expect.anything())
  })
  it('取消后立即停止尝试其他脚本', async () => {
    const ac = new AbortController()
    const second = makeSource('lx.two')
    const save = vi.fn(async () => {
      ac.abort()
      throw new Error('已取消')
    })
    await expect(run([makeSource('lx.one'), second], save, request, ac.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(second.getMusicUrl).not.toHaveBeenCalled()
  })
  it('首次解析短暂断网时原档位重试，超过次数就停止', async () => {
    vi.useFakeTimers()
    try {
      const only = makeSource('lx.one')
      vi.mocked(only.getMusicUrl).mockRejectedValueOnce(new Error('超时'))
      const promise = run([only], async () => file)
      await vi.advanceTimersByTimeAsync(1000)
      expect((await promise).result).toBe(file)
      expect(only.getMusicUrl).toHaveBeenCalledTimes(2)
      vi.mocked(only.getMusicUrl).mockClear().mockRejectedValue(new Error('超时'))
      const failure = expect(run([only], async () => file)).rejects.toThrow('有效链接')
      await vi.advanceTimersByTimeAsync(10000)
      await failure
      expect(only.getMusicUrl).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
  it('写入失败不再重复下载，也不泄漏签名链接', async () => {
    const save = vi.fn(async () => {
      throw new Error('磁盘写入失败 https://example.org/abc?signature=xyz')
    })
    await expect(run([makeSource('lx.one'), makeSource('lx.two')], save)).rejects.toThrow(
      /^磁盘写入失败 \[链接\]$/,
    )
    expect(save).toHaveBeenCalledTimes(1)
  })
})
