import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioOutput } from '../src/adapters/audio'
import { openAudio } from '../src/adapters/streaming'
import { builtinSources, upgradeDisabled } from '../src/builtin-sources'

const invoke = vi.hoisted(() =>
  vi.fn(async (_command: string, _args: { id: string }) => new ArrayBuffer(64)),
)
vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  isTauri: () => true,
  convertFileSrc: (id: string, scheme: string) => scheme + '://localhost/' + id,
}))
vi.mock('../src/adapters/platform', () => ({
  ios: false,
  mobile: false,
  mediaBlob: (bytes: ArrayBuffer) => new Blob([bytes]),
  media: vi.fn(),
}))

describe('旧版音源偏好', () => {
  it('只恢复旧默认组合，保留手动调整、第三方和官方源的开关', () => {
    const legacy = builtinSources.slice(2).map((s) => s.meta.id)
    expect(upgradeDisabled(['qq', ...legacy, 'custom'])).toEqual(['qq', 'custom'])
    const partial = legacy.slice(1)
    expect(upgradeDisabled(partial)).toEqual(partial)
    const disabled = builtinSources.map((s) => s.meta.id)
    expect(upgradeDisabled(disabled)).toEqual(disabled)
  })
})

class TestAudio {
  static failScheme = false
  static duration = 180
  oncanplay?: () => void
  onerror?: () => void
  currentTime = 0
  duration = TestAudio.duration
  paused = true
  private url = ''
  set src(value: string) {
    this.url = value
    queueMicrotask(() => {
      if (TestAudio.failScheme && !value.startsWith('blob:')) this.onerror?.()
      else this.oncanplay?.()
    })
  }
  get src() {
    return this.url
  }
  async play() {
    this.paused = false
  }
  pause() {
    this.paused = true
  }
  removeAttribute() {}
  load() {}
}

describe('播放会话', () => {
  const commands = () => invoke.mock.calls.map(([command]) => command)
  beforeEach(() => {
    invoke.mockClear()
    TestAudio.failScheme = false
    TestAudio.duration = 180
    vi.stubGlobal('window', {})
    vi.stubGlobal('Audio', TestAudio)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('可分段播放时只使用随机会话地址，保留切换进度，旧音轨退场后释放', async () => {
    const controller = new AbortController()
    const output = new AudioOutput()
    const session = await openAudio('https://example.org/audio', controller.signal)
    const el = await output.load(session, controller.signal, () => 42, 0, 180, false)
    expect(el.src).toMatch(/^lumeaudio:\/\/localhost\/[a-f0-9]{32}$/)
    expect(el.currentTime).toBe(42)
    controller.abort()
    expect(commands()).toEqual(['open_audio'])
    await output.load(new Blob(), new AbortController().signal, () => 0, 0, 180, false)
    output.pause()
    expect(commands()).toEqual(['open_audio', 'close_audio'])
    expect(invoke.mock.calls[1][1].id).toBe(invoke.mock.calls[0][1].id)
  })
  it('不支持自定义地址时复用会话完成整首缓冲', async () => {
    TestAudio.failScheme = true
    const { signal } = new AbortController()
    const input = await openAudio('https://example.org/audio', signal)
    const el = await new AudioOutput().load(input, signal, () => 16, 0, 180, false)
    expect(el.src.startsWith('blob:')).toBe(true)
    expect(el.currentTime).toBe(16)
    expect(commands()).toEqual(['open_audio', 'whole_audio', 'close_audio'])
  })
  it('仅含试听片段的候选不再下载完整文件', async () => {
    TestAudio.duration = 30
    const { signal } = new AbortController()
    const input = await openAudio('https://example.org/audio', signal)
    await expect(new AudioOutput().load(input, signal, () => 0, 0, 180, false)).rejects.toThrow('试听')
    expect(commands()).toEqual(['open_audio', 'close_audio'])
  })
  it('取消正在打开的会话只发送一次关闭命令', async () => {
    const controller = new AbortController()
    const input = openAudio('https://example.org/audio', controller.signal)
    controller.abort()
    await expect(input).rejects.toMatchObject({ name: 'AbortError' })
    expect(commands()).toEqual(['open_audio', 'close_audio'])
  })
})
