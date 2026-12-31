import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../src/core/source-engine/types'

const mocks = vi.hoisted(() => {
  const plugin = {
    meta: {
      id: 'qq',
      name: 'QQ 音乐',
      author: 'LumeMusic',
      version: '1.0.0',
      homepage: 'https://y.qq.com',
      supportedPlatforms: ['qq'],
      qualities: ['128k'],
    },
    search: vi.fn(async () => []),
    getMusicUrl: vi.fn(async (song: { id: string }, quality: string) => ({
      url: 'https://audio.test/' + song.id + '.mp3',
      quality,
    })),
    getLyric: vi.fn(async () => ({ format: 'lrc', original: '' })),
    getPic: vi.fn(async () => ''),
  }
  const track = (id: string): Track => ({
    id,
    platform: 'qq',
    title: '歌曲 ' + id,
    artist: '测试歌手',
    album: '测试专辑',
    duration: 180,
  })
  return {
    plugin,
    official: { plugins: [plugin] },
    tracks: [track('a'), track('b')],
    media: vi.fn(async () => new Blob(['audio'])),
  }
})

vi.mock('../src/adapters/official', () => ({ createOfficial: () => mocks.official }))
vi.mock('../src/adapters/platform', () => ({
  native: true,
  library: {
    get: async () => undefined,
    read: async () => [],
    put: async () => {},
  },
  localBlob: async () => new Blob(),
  ios: false,
  mobile: false,
  media: mocks.media,
  mediaBlob: (bytes: ArrayBuffer) => new Blob([bytes]),
  http: vi.fn(),
  metadata: vi.fn(),
}))
vi.mock('../src/adapters/audio', () => ({
  AudioOutput: class {
    element: {
      paused: boolean
      ended: boolean
      currentTime: number
      duration: number
      error: null
      volume: number
      onended: (() => void) | null
      onerror: (() => void) | null
      play: () => Promise<void>
      pause: () => void
    } | null = null
    analyser = undefined
    wake() {}
    setVolume() {}
    pause() {
      if (this.element) this.element.paused = true
    }
    async resume() {
      await this.element?.play()
    }
    seek() {}
    async load() {
      const el = {
        paused: false,
        ended: false,
        currentTime: 0,
        duration: 180,
        error: null,
        volume: 1,
        onended: null,
        onerror: null,
        play: async () => {
          el.paused = false
        },
        pause: () => {
          el.paused = true
        },
      }
      this.element = el
      return el
    }
  },
}))
vi.mock('../src/core/studio', () => ({
  tracks: mocks.tracks,
  renderTrack: vi.fn(),
}))
vi.mock('../src/builtin-sources', () => ({
  builtinSources: [],
  builtinSourceIds: new Set(),
  upgradeDisabled: (ids: string[]) => ids,
}))

import { play, playNext, stop, usePlayer, quality, reorderQueue } from '../src/store'

describe('播放预加载', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.plugin.getMusicUrl.mockClear()
    mocks.plugin.getLyric.mockClear()
    mocks.media.mockClear()
    usePlayer.setState({
      queue: mocks.tracks,
      current: mocks.tracks[0],
      playing: false,
      loading: false,
      mode: 'loop',
      quality: 'hires',
      fallback: false,
      lxOnly: false,
      lxVipOnly: true,
      disabled: [],
      plugins: [],
    })
  })
  afterEach(() => {
    stop()
    vi.useRealTimers()
  })

  it('默认开启所有内置音源并首选 320k', () => {
    expect(usePlayer.getInitialState().disabled).toEqual([])
    expect(usePlayer.getInitialState().quality).toBe('320k')
  })

  it('低档回退不会覆盖音质偏好，暂停中切档不自动播放', async () => {
    usePlayer.setState({ quality: '320k' })
    await play(mocks.tracks[0])
    expect(usePlayer.getState().actualQuality).toBe('128k')
    expect(usePlayer.getState().quality).toBe('320k')
    stop()
    quality('flac')
    expect(usePlayer.getState().quality).toBe('flac')
    expect(usePlayer.getState().playing).toBe(false)
    expect(mocks.media).toHaveBeenCalledOnce()
  })
  it('队列改序后预载新的下一首', async () => {
    const third = { ...mocks.tracks[1], id: 'c' }
    await play(mocks.tracks[0], [...mocks.tracks, third])
    await vi.advanceTimersByTimeAsync(1000)
    reorderQueue(2, 1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.plugin.getMusicUrl.mock.calls.map(([song]) => song.id)).toEqual(['a', 'b', 'c'])
    await play(third)
    expect(mocks.media).toHaveBeenCalledTimes(3)
  })
  it('下一首播放把歌曲放到当前歌曲之后并移走队列中的旧位置', () => {
    const third = { ...mocks.tracks[1], id: 'c' }
    const fourth = { ...mocks.tracks[1], id: 'd' }
    usePlayer.setState({ queue: [...mocks.tracks, third], current: mocks.tracks[0] })
    playNext(fourth)
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['a', 'd', 'b', 'c'])
    expect(usePlayer.getState().notice).toBe('已设为下一首播放')
    playNext(third)
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['a', 'c', 'd', 'b'])
    playNext(mocks.tracks[0])
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['a', 'c', 'd', 'b'])
    expect(usePlayer.getState().notice).toBe('当前歌曲正在播放')
  })
  it('默认开启仅 VIP 歌曲使用 LX 解析', () => {
    expect(usePlayer.getInitialState().lxVipOnly).toBe(true)
  })

  it('当前歌曲开始播放后预载下一首，切歌时直接复用已下载的音频', async () => {
    await play(mocks.tracks[0])
    expect(usePlayer.getState().playing).toBe(true)
    expect(mocks.media).toHaveBeenCalledTimes(1)
    expect(mocks.plugin.getMusicUrl).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1000)
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.media).toHaveBeenCalledTimes(2)
    expect(mocks.plugin.getMusicUrl).toHaveBeenCalledTimes(2)

    await play(mocks.tracks[1])
    expect(usePlayer.getState().current.id).toBe('b')
    expect(usePlayer.getState().playing).toBe(true)
    expect(mocks.media).toHaveBeenCalledTimes(2)
    expect(mocks.plugin.getMusicUrl).toHaveBeenCalledTimes(2)
  })
})
