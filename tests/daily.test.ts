import { describe, expect, it } from 'vitest'
import { mapDailySongs } from '../src/adapters/official'

describe('账号每日推荐歌曲映射', () => {
  it('把网易云每日推荐条目转换为可播放曲目并去重', () => {
    const songs = mapDailySongs('netease', [
      {
        id: 101,
        name: '每日歌曲',
        ar: [{ name: '歌手' }],
        al: { name: '专辑', picUrl: 'https://example.org/cover.jpg' },
        dt: 180000,
        fee: 1,
      },
      { id: 101, name: '重复歌曲', ar: [{ name: '歌手' }], al: { name: '专辑' }, dt: 180000 },
      { id: 102, name: '第二首', ar: [{ name: '其他歌手' }], al: { name: '专辑' }, dt: 90000 },
      { invalid: true },
    ])
    expect(songs.map((song) => song.id)).toEqual(['101', '102'])
    expect(songs[0]).toMatchObject({
      platform: 'netease',
      title: '每日歌曲',
      artist: '歌手',
      album: '专辑',
      duration: 180,
      cover: 'https://example.org/cover.jpg',
      vip: true,
    })
    expect(songs[1].duration).toBe(90)
  })
  it('映射 QQ 音乐每日推荐歌单条目', () => {
    const songs = mapDailySongs('qq', [
      {
        songmid: 'qqdaily1',
        songname: 'QQ 每日歌曲',
        singer: [{ name: '歌手 A' }],
        album: { mid: 'albummid', name: '专辑' },
        interval: 200,
        pay: { payplay: 0 },
      },
      {
        songmid: 'qqdaily2',
        songname: 'QQ 第二首',
        singer: [{ name: '歌手 B' }],
        album: { mid: 'albummid2', name: '专辑 2' },
        interval: 150,
      },
    ])
    expect(songs).toHaveLength(2)
    expect(songs[0]).toMatchObject({
      platform: 'qq',
      id: 'qqdaily1',
      title: 'QQ 每日歌曲',
      artist: '歌手 A',
      album: '专辑',
      duration: 200,
      cover: 'https://y.gtimg.cn/music/photo_new/T002R300x300M000albummid.jpg',
    })
  })
})
