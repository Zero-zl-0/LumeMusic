import { describe, it, expect } from 'vitest'
import { advance, modeName, nextMode } from '../src/core/playback'

describe('播放模式', () => {
  it('列表循环到底后回到第一首，也能向前回绕', () => {
    expect(advance(5, 6, 'loop', 1, true)).toBe(0)
    expect(advance(2, 6, 'loop', 1, false)).toBe(3)
    expect(advance(0, 6, 'loop', -1, false)).toBe(5)
    expect(advance(0, 1, 'loop', 1, true)).toBe(0)
  })
  it('单曲循环只在自动续播时重复当前歌曲，手动切歌照常前进', () => {
    expect(advance(2, 6, 'repeat', 1, true)).toBe(2)
    expect(advance(2, 6, 'repeat', 1, false)).toBe(3)
    expect(advance(2, 6, 'repeat', -1, false)).toBe(1)
  })
  it('随机播放不会停在当前歌曲，单曲队列保持自身', () => {
    for (const value of [0, 0.2, 0.5, 0.8, 0.999]) {
      const next = advance(2, 6, 'shuffle', 1, true, () => value)
      expect(next).not.toBe(2)
      expect(next).toBeGreaterThanOrEqual(0)
      expect(next).toBeLessThan(6)
    }
    expect(advance(0, 1, 'shuffle', 1, true)).toBe(0)
  })
  it('当前歌曲不在队列中时从开头或末尾开始', () => {
    expect(advance(-1, 4, 'loop', 1, true)).toBe(0)
    expect(advance(-1, 4, 'loop', -1, true)).toBe(3)
    expect(advance(9, 4, 'repeat', 1, true)).toBe(0)
  })
  it('模式按钮按 列表循环 → 单曲循环 → 随机播放 循环切换', () => {
    expect(nextMode('loop')).toBe('repeat')
    expect(nextMode('repeat')).toBe('shuffle')
    expect(nextMode('shuffle')).toBe('loop')
    expect(modeName).toEqual({ loop: '列表循环', repeat: '单曲循环', shuffle: '随机播放' })
  })
})
