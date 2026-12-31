import { describe, expect, it } from 'vitest'
import { playNextQueueTracks, removeQueueTracks, reorderQueueTracks } from '../src/core/queue'
import type { Track } from '../src/core/source-engine/types'

const track = (id: string, platform: Track['platform'] = 'studio'): Track => ({
  platform,
  id,
  title: id,
  artist: 'LumeMusic',
  album: '',
  duration: 1,
})
const ids = (items: Track[]) => items.map((item) => item.id)

describe('播放队列编辑', () => {
  it('批量移除指定曲目并保留其余顺序', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => track(id))
    const next = removeQueueTracks(items, ['studio::b', 'studio::d'])
    expect(ids(next)).toEqual(['a', 'c'])
    expect(ids(items)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('按最终下标移动歌曲且不改动原数组', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => track(id))
    expect(ids(reorderQueueTracks(items, 0, 2))).toEqual(['b', 'c', 'a', 'd'])
    expect(ids(reorderQueueTracks(items, 3, 1))).toEqual(['a', 'd', 'b', 'c'])
    expect(reorderQueueTracks(items, 1, 1)).toBe(items)
    expect(reorderQueueTracks(items, -1, 2)).toBe(items)
    expect(reorderQueueTracks(items, 2, 9)).toBe(items)
    expect(ids(items)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('按平台与来源 ID 区分同编号歌曲', () => {
    const netease = track('1', 'netease')
    const qq = track('1', 'qq')
    expect(ids(removeQueueTracks([netease, qq], ['netease::1']))).toEqual(['1'])
    expect(ids(removeQueueTracks([netease, qq], ['qq::1']))).toEqual(['1'])
    expect(ids(removeQueueTracks([netease, qq], ['kugou::1']))).toEqual(['1', '1'])
  })
})

describe('下一首播放', () => {
  it('把歌曲插入到当前歌曲之后且不改动原数组', () => {
    const items = ['a', 'b', 'c'].map((id) => track(id))
    const next = playNextQueueTracks(items, track('d'), items[0])
    expect(ids(next)).toEqual(['a', 'd', 'b', 'c'])
    expect(ids(items)).toEqual(['a', 'b', 'c'])
  })
  it('已在队列中的歌曲移动到当前歌曲之后而不是重复', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => track(id))
    expect(ids(playNextQueueTracks(items, items[3], items[1]))).toEqual(['a', 'b', 'd', 'c'])
    expect(ids(playNextQueueTracks(items, items[0], items[1]))).toEqual(['b', 'a', 'c', 'd'])
    expect(playNextQueueTracks(items, items[2], items[1])).toBe(items)
  })
  it('当前歌曲不在队列或队列为空时插到队首', () => {
    const items = ['a', 'b'].map((id) => track(id))
    const outsider = track('current')
    expect(ids(playNextQueueTracks(items, track('c'), outsider))).toEqual(['c', 'a', 'b'])
    expect(ids(playNextQueueTracks([], track('c'), outsider))).toEqual(['c'])
  })
  it('当前歌曲自身不会重复插入', () => {
    const items = ['a', 'b'].map((id) => track(id))
    expect(playNextQueueTracks(items, items[0], items[0])).toBe(items)
  })
  it('按平台与来源 ID 区分同编号歌曲', () => {
    const netease = track('1', 'netease')
    const qq = track('1', 'qq')
    const next = playNextQueueTracks([netease, qq], track('1', 'kugou'), netease)
    expect(next.map((item) => item.platform)).toEqual(['netease', 'kugou', 'qq'])
  })
})
