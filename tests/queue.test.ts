import { describe, expect, it } from 'vitest'
import { removeQueueTracks, reorderQueueTracks } from '../src/core/queue'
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
