import type { Track } from './source-engine/types'
const sessions = [
  ['月光漫游', 'Luna Echo', 'Moonlit Tides', '深夜 · 氛围', 78],
  ['风经过的夏天', '青屿', 'Summer Letters', '清新 · 轻音乐', 102],
  ['Sunset Drive', 'Mira Lane', 'Golden Hour', '落日 · 节拍', 87],
  ['深海回响', 'Tide Theory', 'Below Blue', '纯净 · 氛围', 72],
  ['Blue Note Café', 'The Ember Trio', 'After Hours', '慵懒 · 爵士', 96],
  ['花与微光', '眠川', 'Bloom', '治愈 · 钢琴', 82],
  ['Neon Highway', 'Nova Park', 'City Lights', '夜行 · 电子', 112],
  ['远山来信', '北纬 47°', 'Northbound', '专注 · 环境', 68],
  ['A Different Sun', 'Arlo West', 'Solstice', '午后 · 律动', 104],
  ['失重星球', 'Orbit 09', 'Zero Gravity', '太空 · 冥想', 74],
] as const
export const tracks: Track[] = sessions.map(([title, artist, album, , bpm], i) => ({
  id: String(i),
  platform: 'studio',
  title,
  artist,
  album,
  duration: Math.round((48 * 4 * 60) / bpm),
  cover: i === 0 ? '/moon.jpg' : '/' + (i - 1) + '.jpg',
}))
export const moods = [
  '月光漫游',
  '夏日微风',
  '落日随行',
  '深蓝海域',
  '爵士咖啡馆',
  '花间漫步',
  '夜色霓虹',
  '空山新雨',
  '日光留声',
  '星际旅行',
].map((title, i) => ({
  id: 'studio-' + i,
  title,
  description: sessions[i][3],
  tracks: [0, 3, 5, 7, 1, 8].map((n) => tracks[(i + n) % tracks.length]),
}))
export function renderTrack(track: Track) {
  return new Promise<Blob>((resolve, reject) => {
    const worker = new Worker(new URL('./studio.worker.ts', import.meta.url), { type: 'module' })
    const stop = () => {
      clearTimeout(timer)
      worker.terminate()
    }
    const timer = setTimeout(() => {
      stop()
      reject(new Error('音频渲染超时'))
    }, 12000)
    worker.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      stop()
      resolve(new Blob([ev.data], { type: 'audio/wav' }))
    }
    worker.onerror = () => {
      stop()
      reject(new Error('音频渲染失败'))
    }
    worker.postMessage({
      index: Number(track.id),
      seconds: track.duration,
      bpm: sessions[Number(track.id)][4],
    })
  })
}
