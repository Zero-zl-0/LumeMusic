import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(async (..._args: unknown[]) => new ArrayBuffer(8)),
  media: vi.fn(async (..._args: unknown[]) => new Blob(['audio'], { type: 'audio/mpeg' })),
}))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
  isTauri: () => true,
  convertFileSrc: (id: string, scheme: string) => scheme + '://localhost/' + id,
}))
vi.mock('../src/adapters/platform', () => ({
  ios: true,
  mobile: true,
  media: (...args: unknown[]) => mocks.media(...args),
  mediaBlob: (bytes: ArrayBuffer) => new Blob([bytes]),
}))

import { openAudio, type AudioInput } from '../src/adapters/streaming'

describe('iOS 在线播放音频来源', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    mocks.invoke.mockClear()
    mocks.media.mockClear()
  })

  it('iOS 不使用自定义协议分段播放，改为整首缓冲', async () => {
    vi.stubGlobal('window', {})
    const controller = new AbortController()
    const input: AudioInput = await openAudio('https://example.org/song.mp3', controller.signal)
    expect(input).toBeInstanceOf(Blob)
    expect(mocks.media).toHaveBeenCalledWith(
      'https://example.org/song.mp3',
      false,
      30000,
      controller.signal,
    )
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
