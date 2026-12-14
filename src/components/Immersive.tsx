import { useEffect, useRef } from 'react'
import { ChevronDown, FileMusic } from 'lucide-react'
import { output, seek, usePlayer, loadLyrics, notify } from '../store'
import { Art, Favorite, Icon } from './common'
import { Transport } from './FloatingPlayerDock'
function Spectrum() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    let frame = 0
    const samples = new Uint8Array(256)
    const draw = () => {
      const analyser = output.analyser
      ctx.clearRect(0, 0, 600, 120)
      if (analyser) {
        analyser.getByteFrequencyData(samples)
        ctx.fillStyle = 'rgba(179,170,245,.7)'
        for (let i = 0; i < 75; i++) {
          const h = 2 + samples[i] * 0.4
          ctx.fillRect(i * 8, 60 - h / 2, 4, h)
        }
      }
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [])
  return <canvas ref={ref} width="600" height="120" />
}
function LyricsPane() {
  const lines = usePlayer((s) => s.lyrics),
    position = usePlayer((s) => s.position) * 1000
  const current = usePlayer((s) => s.current)
  const index = lines.findLastIndex((l) => l.start <= position)
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    pane.current?.children[Math.max(0, index)]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [index, lines])
  if (!lines.length)
    return (
      <div className="instrumental">
        <Spectrum />
        <p>{current.platform === 'studio' ? '纯音乐，请欣赏' : '暂无同步歌词'}</p>
      </div>
    )
  return (
    <div ref={pane} className="lyrics">
      {lines.map((line, i) => (
        <button key={i} onClick={() => seek(line.start / 1000)} className={i === index ? 'focus' : ''}>
          {line.words.length
            ? line.words.map((w, j) => (
                <span
                  key={j}
                  style={{
                    backgroundSize:
                      (i === index
                        ? Math.max(
                            0,
                            Math.min(100, ((position - w.start) * 100) / Math.max(1, w.end - w.start)),
                          )
                        : 0) + '% 100%',
                  }}
                >
                  {w.text}
                </span>
              ))
            : line.text}
          {line.translation && <small>{line.translation}</small>}
        </button>
      ))}
    </div>
  )
}
export function Immersive({ close }: { close: () => void }) {
  const t = usePlayer((s) => s.current),
    cover = usePlayer((s) => s.cover),
    status = usePlayer((s) => s.status),
    hasLyrics = usePlayer((s) => !!s.lyrics.length)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="immersive">
      <div className="absolute top-5 right-5">
        <input
          ref={input}
          hidden
          type="file"
          accept=".lrc,.yrc,.krc"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void loadLyrics(f).catch(notify)
          }}
        />
        <Icon title="导入本地歌词" onClick={() => input.current?.click()}>
          <FileMusic />
        </Icon>
      </div>
      <Icon title="收起播放页" onClick={close}>
        <ChevronDown />
      </Icon>
      <div className="big-disc">
        <Art url={cover || t.cover} />
        <div className="big-title">
          <div>
            <h2>{t.title}</h2>
            <p>
              {t.artist} {status && ' · ' + status}
            </p>
          </div>
          <Favorite track={t} />
        </div>
        <Transport />
        {hasLyrics && <Spectrum />}
      </div>
      <LyricsPane />
    </div>
  )
}
