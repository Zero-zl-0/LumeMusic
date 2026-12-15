import { Unzlib } from 'fflate'
import type { Line, Lyrics, Word } from './source-engine/types'
export function decodeKrc(data: Uint8Array) {
  if (data.length > 2097152 || String.fromCharCode(...data.slice(0, 4)) !== 'krc1')
    throw new Error('无效 KRC')
  const mask = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]
  const bytes = data.slice(4).map((v, i) => v ^ mask[i % 16])
  const chunks: BlobPart[] = []
  let total = 0
  const decoder = new Unzlib((chunk) => {
    total += chunk.length
    if (total > 4194304) throw new Error('KRC 解压过大')
    chunks.push(chunk.slice())
  })
  for (let i = 0; i < bytes.length; i += 1024)
    decoder.push(bytes.subarray(i, i + 1024), i + 1024 >= bytes.length)
  return new Blob(chunks).text()
}
function parse(text: string): Line[] {
  const lines: Line[] = []
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0)
  for (const raw of text.split(/\r?\n/)) {
    const prefix = raw.match(/^\[(\d+),(\d+)\](.*)$/)
    if (prefix) {
      const start = Number(prefix[1]) - offset
      const words: Word[] = []
      for (const m of prefix[3].matchAll(/([<(])(\d+),(\d+)(?:,\d+)?[>)]([^<(]*)/g)) {
        const time = Number(m[2]) + (m[1] === '<' ? start : -offset)
        words.push({ start: time, end: time + Number(m[3]), text: m[4] })
      }
      lines.push({
        start,
        end: start + Number(prefix[2]),
        words,
        text: words.map((w) => w.text).join('') || prefix[3],
      })
    } else {
      const value = raw.replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, '').trim()
      if (!value) continue
      for (const m of raw.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) {
        const start =
          Number(m[1]) * 60000 +
          Number(m[2]) * 1000 +
          Number((m[3] ?? '').padEnd(3, '0').slice(0, 3)) -
          offset
        lines.push({ start, end: Infinity, words: [], text: value })
      }
    }
  }
  return lines.sort((a, b) => a.start - b.start)
}
export function parseLyrics(data: Lyrics) {
  const lines = parse(data.original)
  const translations = parse(data.translation ?? '')
  let j = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    l.end = Math.min(l.end, lines[i + 1]?.start ?? Infinity)
    while (j < translations.length && translations[j].start < l.start - 400) j++
    if (translations[j] && Math.abs(translations[j].start - l.start) <= 400)
      l.translation = translations[j++].text
  }
  return lines
}

export function lyricIndex(lines: readonly Line[], milliseconds: number) {
  let lo = 0,
    hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid].start <= milliseconds) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
