import { describe, it, expect } from 'vitest'
import { advance, modeName, nextMode, readPlayback } from '../src/core/playback'
import { keyOf, type Track } from '../src/core/source-engine/types'

describe('恢复上次播放', () => {
  const a: Track = { id: '1', title: '第一首', artist: '甲', album: '', duration: 180, platform: 'qq' }
  const b: Track = { ...a, title: '第二首', platform: 'netease' }
  const point = { id: keyOf(b), position: 53.2, duration: 181, mode: 'shuffle' }
  it('按平台和歌曲 ID 找回原曲目，保持队列顺序、播放模式和进度', () => {
    expect(readPlayback({ point, queue: [a, b] }, [])).toMatchObject({
      queue: [a, b],
      current: b,
      duration: 181,
      position: 53.2,
      mode: 'shuffle',
    })
  })
  it('不会恢复清空的队列、移除的当前曲目或失效的本地文件', () => {
    expect(readPlayback({ point, queue: [] }, [])).toBeUndefined()
    expect(readPlayback({ point, queue: [a] }, [])).toBeUndefined()
    const file: Track = { ...b, platform: 'local' }
    const saved = { point: { ...point, id: keyOf(file) }, queue: [a, file] }
    expect(readPlayback(saved, [])).toBeUndefined()
    expect(readPlayback(saved, [file])?.current).toEqual(file)
  })
  it('跳过损坏的行，避免从音轨末尾恢复', () => {
    const saved = { point: { ...point, position: 181 }, queue: [null, b] }
    expect(readPlayback(saved, [])).toMatchObject({ position: 0, queue: [b] })
    expect(readPlayback({ ...saved, point: {} }, [])).toBeUndefined()
  })
})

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
