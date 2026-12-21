import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ contexts: 0 }))
vi.mock('../src/adapters/platform', () => ({ ios: true, mobile: true }))

import { AudioOutput } from '../src/adapters/audio'

describe('iOS 后台播放', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    state.contexts = 0
  })

  it('iOS 不创建会被后台挂起的 Web Audio 图，保留原生音频元素播放', () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          state.contexts++
        }
      },
    )
    const output = new AudioOutput()
    output.wake()
    expect(state.contexts).toBe(0)
    expect(output.analyser).toBeUndefined()
  })
})
