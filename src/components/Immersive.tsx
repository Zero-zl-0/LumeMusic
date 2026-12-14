import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronDown,
  FileMusic,
  MessageCircle,
  MicVocal,
  Download,
  Volume2,
  VolumeX,
  Music2,
} from 'lucide-react'
import { output, seek, usePlayer, loadLyrics, notify, toggle, prefer } from '../store'
import { coverScale } from '../core/artwork'
import { Icon, Range, useCover, useTrackCover } from './common'
import { desktop } from '../adapters/platform'
import { keyOf, remote, type SongMeta } from '../core/source-engine/types'
import { Transport } from './FloatingPlayerDock'
import { DownloadSheet } from './Downloads'
import { WindowControls } from './TitleBar'
import { SongComments } from './SongComments'

function useMotion() {
  const enabled = usePlayer((s) => s.motion)
  const [reduce, set] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => set(q.matches)
    q.addEventListener('change', change)
    return () => q.removeEventListener('change', change)
  }, [])
  return enabled && !reduce
}

function Spectrum({ mini = false }: { mini?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const playing = usePlayer((s) => s.playing)
  const motion = useMotion()
  const light = usePlayer((s) => s.light)
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas?.getContext('2d')
    if (!ctx || !canvas) return
    const bars = mini ? 5 : 68,
      w = canvas.width,
      h = canvas.height
    const values = new Uint8Array(256)
    let frame = 0,
      last = -100
    const draw = (now: number) => {
      const analyser = output.analyser
      if (playing && motion) frame = requestAnimationFrame(draw)
      if (now - last < 32) return
      last = now
      if (analyser && playing && motion) analyser.getByteFrequencyData(values)
      ctx.clearRect(0, 0, w, h)
      ctx.lineCap = 'round'
      ctx.lineWidth = mini ? 6 : 5
      ctx.strokeStyle = light ? '#7056c1' : '#cdc0ff'
      for (let i = 0; i < bars; i++) {
        const x = ((i + 0.5) * w) / bars
        const v = values[mini ? i * 3 + 1 : Math.floor(Math.abs(i - bars / 2) * 1.25)]
        const rest = mini ? [0.15, 0.4, 0.65, 0.32, 0.18][i] : 0.045 + 0.13 * Math.sin(i * 0.4) ** 2
        const amp = playing && motion ? 0.04 + 0.86 * (v / 255) ** 1.4 : rest
        const height = amp * (h - 10)
        ctx.globalAlpha = mini ? 1 : 0.22 + 0.65 * Math.sin((Math.PI * i) / bars)
        ctx.beginPath()
        ctx.moveTo(x, (h - height) / 2)
        ctx.lineTo(x, (h + height) / 2)
        ctx.stroke()
      }
    }
    draw(0)
    return () => cancelAnimationFrame(frame)
  }, [playing, motion, mini, light])
  return <canvas ref={ref} aria-hidden width={mini ? 60 : 680} height={mini ? 52 : 166} />
}

function ActiveWords({ words }: { words: import('../core/source-engine/types').Word[] }) {
  const position = usePlayer((s) => s.position) * 1000
  return (
    <>
      {words.map((w, j) => (
        <span
          key={j}
          style={
            {
              '--progress':
                Math.max(0, Math.min(100, ((position - w.start) * 100) / Math.max(1, w.end - w.start))) +
                '%',
            } as CSSProperties
          }
        >
          {w.text}
        </span>
      ))}
    </>
  )
}
function LyricsPane({ importFile }: { importFile: () => void }) {
  const lines = usePlayer((s) => s.lyrics)
  const current = usePlayer((s) => s.current)
  const motion = useMotion()
  const index = usePlayer((s) => s.lyrics.findLastIndex((line) => line.start <= s.position * 1000))
  const pane = useRef<HTMLDivElement>(null)
  const active = Math.max(index, 0)
  const scrollTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  function center(smooth: boolean) {
    const root = pane.current
    const row = root?.querySelector<HTMLElement>('.focus')
    if (!root || !row) return
    root.scrollTo({
      top: row.offsetTop + (row.offsetHeight - root.clientHeight) / 2,
      behavior: smooth ? 'smooth' : 'instant',
    })
  }
  useLayoutEffect(() => {
    const root = pane.current
    if (!root) return
    center(false)
    const observer = new ResizeObserver(() => center(false))
    observer.observe(root)
    return () => {
      observer.disconnect()
      clearTimeout(scrollTimer.current)
      scrollTimer.current = undefined
    }
  }, [lines])
  useEffect(() => {
    if (!scrollTimer.current) center(motion)
  }, [active, motion])
  const browse = () => {
    clearTimeout(scrollTimer.current)
    scrollTimer.current = setTimeout(() => {
      scrollTimer.current = undefined
      center(motion)
    }, 3200)
  }
  if (!lines.length)
    return (
      <div className="instrumental">
        <Spectrum />
        <h2>{current.platform === 'studio' ? '纯音乐，请欣赏' : '暂无同步歌词'}</h2>
        <button onClick={importFile}>
          <FileMusic />
          导入歌词
        </button>
      </div>
    )
  return (
    <div ref={pane} className="lyrics" onWheel={browse} onTouchMove={browse}>
      {lines.map((line, i) => {
        const offset = Math.abs(i - active)
        return (
          <button
            key={i}
            onClick={() => {
              clearTimeout(scrollTimer.current)
              scrollTimer.current = undefined
              seek(line.start / 1000)
              if (i === active) center(motion)
            }}
            className={offset === 0 ? 'focus' : offset === 1 ? 'near' : ''}
            aria-current={offset === 0 ? 'true' : undefined}
          >
            {line.words.length && offset === 0 ? (
              <ActiveWords words={line.words} />
            ) : (
              line.text || line.words.map((w) => w.text).join('')
            )}
            {line.translation && <small>{line.translation}</small>}
          </button>
        )
      })}
    </div>
  )
}

function Cover({ src }: { src?: string }) {
  const [failed, error] = useState(false)
  if (!src || failed)
    return (
      <span className="art">
        <Music2 />
      </span>
    )
  return (
    <span className="art">
      <img
        src={src}
        alt=""
        draggable={false}
        style={{ objectPosition: src === '/moon.jpg' ? '81% center' : 'center' }}
        onError={() => error(true)}
        onLoad={(e) => {
          const image = e.currentTarget
          if (Math.abs(image.naturalWidth - image.naturalHeight) > 2) return
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 80
          const ctx = canvas.getContext('2d')
          if (!ctx) return
          ctx.drawImage(image, 0, 0, 80, 80)
          image.style.transform = 'scale(' + coverScale(ctx.getImageData(0, 0, 80, 80).data, 80) + ')'
        }}
      />
    </span>
  )
}
function ToneArm() {
  const angle = usePlayer((s) => Math.floor(6 * Math.min(1, s.position / Math.max(1, s.duration))) - 6)
  return (
    <svg className="tone-arm" viewBox="0 0 96 220" aria-hidden>
      <defs>
        <linearGradient id="chrome">
          <stop stopColor="#797a91" />
          <stop offset=".18" stopColor="#eeeef6" />
          <stop offset=".46" stopColor="white" />
          <stop offset=".76" stopColor="#afb1c6" />
          <stop offset="1" stopColor="#696b84" />
        </linearGradient>
        <radialGradient id="pivot" cx=".36" cy=".25" r=".8">
          <stop stopColor="white" />
          <stop offset=".45" stopColor="#dfdfea" />
          <stop offset=".8" stopColor="#aaadbf" />
          <stop offset="1" stopColor="#777b93" />
        </radialGradient>
        <linearGradient id="needle" x2=".8" y2=".6">
          <stop stopColor="#535572" />
          <stop offset="1" stopColor="#14131e" />
        </linearGradient>
      </defs>
      <circle cx="64" cy="32" r="29" fill="#303044" />
      <circle cx="64" cy="32" r="26" fill="url(#pivot)" />
      <g className="arm-lever" style={{ '--angle': angle + 'deg' } as CSSProperties}>
        <path d="M64 26 V128 Q64 145 53 157 L21 191" fill="none" stroke="#56596c" strokeWidth="10" />
        <path d="M64 26 V128 Q64 145 53 157 L21 191" fill="none" stroke="#bec2d1" strokeWidth="8" />
        <path d="M62 27 V127 Q62 144 51 155 L19 189" fill="none" stroke="#fff" strokeWidth="3" />
        <rect x="55" y="11" width="18" height="58" rx="4" fill="url(#chrome)" />
        <g transform="translate(27 185) rotate(43)">
          <rect x="-9" y="-21" width="18" height="43" rx="4" fill="url(#needle)" />
          <rect x="-7" y="12" width="14" height="8" rx="2" fill="#c2b1ff" />
          <path d="M5 -12h22" stroke="#e9eaf4" strokeWidth="4" strokeLinecap="round" />
        </g>
      </g>
      <circle cx="64" cy="32" r="15" fill="#55556d" />
      <circle cx="64" cy="32" r="13" fill="url(#pivot)" />
      <circle cx="64" cy="32" r="4" fill="#73768a" />
    </svg>
  )
}
function Level() {
  const volume = usePlayer((s) => s.volume)
  const previous = useRef(volume || 0.68)
  return (
    <div className="detail-volume">
      <Icon
        title={volume ? '静音' : '恢复音量'}
        onClick={() => {
          if (volume) previous.current = volume
          prefer({ volume: volume ? 0 : previous.current })
        }}
      >
        {volume ? <Volume2 /> : <VolumeX />}
      </Icon>
      <div className="detail-slider">
        <Range label="详情页音量" value={volume} change={(v) => prefer({ volume: v })} />
      </div>
    </div>
  )
}
function DetailPane({
  track,
  panel,
  importFile,
}: {
  track: import('../core/source-engine/types').Track
  panel: 'lyrics' | 'comments'
  importFile: () => void
}) {
  const [visited, set] = useState(false)
  useEffect(() => {
    if (panel === 'comments') set(true)
  }, [panel])
  return (
    <>
      {panel === 'lyrics' && (
        <div className="listening-pane lyrics-view">
          <LyricsPane importFile={importFile} />
        </div>
      )}
      {(visited || panel === 'comments') && (
        <div className="listening-pane comments-view" hidden={panel !== 'comments'}>
          <SongComments track={track} />
        </div>
      )}
    </>
  )
}
export function Immersive({ close }: { close: () => void }) {
  const t = usePlayer((s) => s.current),
    url = usePlayer((s) => s.cover || s.current.cover),
    playing = usePlayer((s) => s.playing),
    status = usePlayer((s) => s.status)
  const [panel, select] = useState<'lyrics' | 'comments'>('lyrics')
  const [download, choose] = useState<SongMeta>()
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const resolved = useTrackCover(t)
  const src = useCover(url || resolved)
  const key = keyOf(t)
  const importFile = () => input.current?.click()
  useLayoutEffect(() => {
    const previous = document.activeElement
    const hidden = document.querySelectorAll<HTMLElement>('.shell>.sidebar,.shell>.main,.shell>.dock')
    hidden.forEach((el) => {
      el.inert = true
    })
    root.current?.focus({ preventScroll: true })
    return () => {
      hidden.forEach((el) => {
        el.inert = false
      })
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div
      className={'immersive' + (playing ? ' is-playing' : '')}
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="歌曲详情"
    >
      <div className="listening-bg" aria-hidden>
        {src && <img src={src} key={src} alt="" />}
        <i />
        <i />
        <i />
      </div>
      <div className="listening-bar" data-tauri-drag-region>
        <div className="listening-state" data-tauri-drag-region>
          <Icon title="收起播放页" onClick={close}>
            <ChevronDown />
          </Icon>
          <Spectrum mini />
          <span>{playing ? '正在播放' : '已暂停'}</span>
        </div>
        <div className="listening-tabs" role="group" aria-label="歌曲详情视图" data-panel={panel}>
          <button onClick={() => select('lyrics')} aria-pressed={panel === 'lyrics'}>
            <MicVocal />
            歌词
          </button>
          <button onClick={() => select('comments')} aria-pressed={panel === 'comments'}>
            <MessageCircle />
            评论
          </button>
        </div>
        <div className="listening-tools">
          <input
            ref={input}
            type="file"
            hidden
            accept=".lrc,.yrc,.krc"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file)
                void loadLyrics(file)
                  .then(() => select('lyrics'))
                  .catch(notify)
            }}
          />
          <Icon title="导入本地歌词" onClick={importFile}>
            <FileMusic />
          </Icon>
          <WindowControls />
        </div>
      </div>
      <div className="listening-grid">
        <section className="big-disc" aria-label="播放控制">
          <div className="turntable">
            <button
              className="record"
              title={playing ? '暂停当前歌曲' : '播放当前歌曲'}
              onClick={toggle}
            >
              <span className="record-spin" key={key}>
                <Cover src={src} key={src} />
              </span>
              <span className="spindle" aria-hidden />
            </button>
            <ToneArm />
          </div>
          <div className="big-title">
            <div key={key} className="record-info">
              <h2 className="truncate" title={t.title}>
                {t.title}
              </h2>
              <p className="truncate" title={t.artist + (t.album ? ' · ' + t.album : '')}>
                {t.artist}
                {t.album && ' · ' + t.album}
              </p>
            </div>
            {desktop && remote(t) && (
              <Icon title="下载当前歌曲" onClick={() => choose(t)}>
                <Download />
              </Icon>
            )}
            <Level />
          </div>
          <Transport track={t} />
          <div className="detail-badges">
            {status && (
              <>
                <Music2 />
                <span className="truncate" title={status}>
                  {status}
                </span>
              </>
            )}
          </div>
        </section>
        <DetailPane key={key} track={t} panel={panel} importFile={importFile} />
      </div>
      {download && <DownloadSheet song={download} close={() => choose(undefined)} />}
    </div>
  )
}
