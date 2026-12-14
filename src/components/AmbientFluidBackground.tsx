import { useEffect, useState } from 'react'
import { useCover } from './common'
import { usePlayer } from '../store'
const initial = ['104 123 198', '155 107 170', '75 103 161']
export function AmbientFluidBackground() {
  const src = useCover(usePlayer((s) => s.cover || s.current.cover))
  const [colors, set] = useState(initial)
  useEffect(() => {
    if (!src) {
      set(initial)
      return
    }
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 24
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(img, 0, 0, 24, 24)
      const rgb = ctx.getImageData(0, 0, 24, 24).data
      const buckets = new Map<number, { sum: number[]; n: number }>()
      for (let j = 0; j < rgb.length; j += 4) {
        const p = [rgb[j], rgb[j + 1], rgb[j + 2]]
        const k = p.reduce((v, c) => v * 5 + Math.floor(c / 56), 0)
        const item = buckets.get(k) ?? { sum: [0, 0, 0], n: 0 }
        item.n++
        p.forEach((c, i) => (item.sum[i] += c))
        buckets.set(k, item)
      }
      const sorted = [...buckets.values()].sort((a, b) => b.n - a.n)
      const tones = sorted.map((x) => x.sum.map((c) => Math.min(235, Math.round((c / x.n) * 0.8 + 65))))
      const first = tones[0]
      const second =
        tones.find((t) => Math.hypot(...t.map((v, i) => v - first[i])) > 92) ?? tones[1] ?? first
      set([first, second, tones[2] ?? first].map((t) => t.join(' ')))
    }
    img.src = src
    return () => {
      img.onload = null
    }
  }, [src])
  return (
    <div aria-hidden className="ambient">
      {colors.map((c, i) => (
        <div key={i} style={{ backgroundColor: 'rgb(' + c + ')' }} />
      ))}
    </div>
  )
}
