import { flushSync } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ChevronDown,
  Ellipsis,
  ListMusic,
  FolderPlus,
  Disc3,
  AudioLines,
  FileMusic,
  MessageCircle,
  MicVocal,
  Download,
  Volume2,
  VolumeX,
  Music2,
} from 'lucide-react'
import { quality, output, seek, usePlayer, loadLyrics, notify, toggle, prefer } from '../store'
import { coverScale } from '../core/artwork'
import { Modal, Icon, Range, time, useCover, useTrackCover } from './common'
import { ArtistAction, ArtistLinks } from './ArtistLinks'
import { native } from '../adapters/platform'
import { useHandheld, useHorizontalSwipe, usePullDown } from './mobileGestures'
import { PlayQueue } from './PlayQueue'
import { Collect } from './CollectionDialogs'
import {
  keyOf,
  remote,
  qualities,
  type Quality,
  type SongMeta,
  type Line,
} from '../core/source-engine/types'
import { Transport } from './FloatingPlayerDock'
import { DownloadSheet } from './Downloads'
import { WindowControls } from './TitleBar'
import { SongComments } from './SongComments'
import { CaptionButton } from './CaptionButton'
import { LyricText } from './LyricText'
import { lyricIndex } from '../core/lyrics'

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

// Mobile playback runs in the native player. When a WebView has no
// live FFT, use the media clock so buffering and pausing also stop the waves.
function sampleSpectrum(bins: Uint8Array<ArrayBuffer>, handheld: boolean) {
  const analyser = output.analyser
  if (analyser) {
    analyser.getByteFrequencyData(bins)
    if (!handheld || bins.some((value) => value > 0)) return
  }
  const audio = output.element
  if (!handheld || !audio) {
    bins.fill(0)
    return
  }
  const time = audio.currentTime
  const pulse = Math.max(0, Math.sin(time * 10.4 + Math.sin(time * 1.7))) ** 3
  for (let i = 0; i < bins.length; i++) {
    const wave = Math.sin(i * 0.35 - time * 4.3) + Math.sin(i * 0.83 + time * 2.8)
    bins[i] = 110 + wave * 34 + pulse * (24 + 48 * Math.exp(-i / 12))
  }
}

function Spectrum({ mini = false }: { mini?: boolean }) {
  const handheld = useHandheld()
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
    const values = new Uint8Array(mini ? 14 : 44)
    let frame = 0,
      last = -100
    const draw = (now: number) => {
      if (playing && motion) frame = requestAnimationFrame(draw)
      if (document.hidden || now - last < 32) return
      last = now
      if (playing && motion) sampleSpectrum(values, handheld)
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
  }, [playing, motion, mini, light, handheld])
  return <canvas ref={ref} aria-hidden width={mini ? 60 : 680} height={mini ? 52 : 166} />
}

// A slow bass envelope keeps the pulse sensitive to transients.
function RecordPulse() {
  const handheld = useHandheld()
  const ref = useRef<HTMLCanvasElement>(null)
  const playing = usePlayer((s) => s.playing)
  const motion = useMotion()
  const light = usePlayer((s) => s.light)
  useEffect(() => {
    const canvas = ref.current
    const table = canvas?.parentElement
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !table || !playing || !motion) return
    const count = 168
    const levels = new Float32Array(count)
    const bins = new Uint8Array(97)
    const radius = 415
    const gradient = ctx.createLinearGradient(60, 100, 940, 860)
    gradient.addColorStop(0, light ? '#6f51b5' : '#d1bdff')
    gradient.addColorStop(0.48, light ? '#7177b9' : '#a4d3ff')
    gradient.addColorStop(1, light ? '#a35b97' : '#ffd2e6')
    ctx.strokeStyle = gradient
    ctx.lineWidth = handheld ? 5 : 3.7
    ctx.lineCap = 'round'
    const rays = Array.from({ length: count }, (_, i) => {
      const a = (i * 2 * Math.PI) / count
      return { x: Math.sin(a), y: Math.cos(a), bin: 1 + Math.round((94 * (1 - Math.cos(a))) / 2) }
    })
    let frame = 0,
      last = 0,
      average = 0,
      beat = 0
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      if (document.hidden || now - last < 32) return
      last = now
      sampleSpectrum(bins, handheld)
      const bass = (bins[1] + bins[2] + bins[3]) / 765
      average += 0.065 * (bass - average)
      beat = Math.max(beat * 0.85, Math.min(1, Math.max(0, bass - average) * 3.6))
      table.style.setProperty('--pulse', beat.toFixed(3))
      ctx.clearRect(0, 0, 1000, 1000)
      for (let i = 0; i < count; i++) {
        const { x, y, bin } = rays[i]
        const amplitude = ((bins[bin - 1] + 2 * bins[bin] + bins[bin + 1]) / 1020) ** 2
        levels[i] += (amplitude - levels[i]) * (amplitude > levels[i] ? 0.52 : 0.15)
        const extent = radius + 3 + levels[i] * 56 + beat * 8
        ctx.globalAlpha = (handheld ? 0.28 : 0.18) + 0.62 * levels[i]
        ctx.beginPath()
        ctx.moveTo(500 + x * radius, 500 + y * radius)
        ctx.lineTo(500 + x * extent, 500 + y * extent)
        ctx.stroke()
      }
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      table.style.removeProperty('--pulse')
    }
  }, [playing, motion, light, handheld])
  return <canvas className="beat-orbit" ref={ref} width={1000} height={1000} aria-hidden />
}

function ActiveWords({ line }: { line: Line }) {
  const position = usePlayer((s) => s.position) * 1000
  return <LyricText line={line} position={position} />
}

function LyricsPane({ importFile }: { importFile: () => void }) {
  const lines = usePlayer((s) => s.lyrics)
  const current = usePlayer((s) => s.current)
  const motion = useMotion()
  const active = usePlayer((s) => lyricIndex(s.lyrics, s.position * 1000))
  const pane = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const timer = useRef<number>(0)
  const [browsing, setBrowsing] = useState(false)
  const trail = useRef<Animation[]>([])
  const cancel = () => {
    cancelAnimationFrame(frame.current)
    for (const animation of trail.current) animation.cancel()
    trail.current = []
  }
  const center = (smooth: boolean) => {
    cancel()
    const root = pane.current
    const row = root?.querySelector<HTMLElement>('.focus') ?? root?.firstElementChild
    if (!root || !(row instanceof HTMLElement)) return
    const start = root.scrollTop
    const target = Math.max(
      0,
      Math.min(
        root.scrollHeight - root.clientHeight,
        row.offsetTop + (row.offsetHeight - root.clientHeight) / 2,
      ),
    )
    const delta = target - start
    if (!smooth || Math.abs(delta) < 2 || Math.abs(delta) > root.clientHeight * 1.5) {
      root.scrollTop = target
      return
    }
    const then = performance.now()
    const duration = Math.min(620, 340 + Math.abs(delta) * 1.3)
    // Let the incoming lines lag the active line slightly without changing the scroll target.
    let neighbour = delta > 0 ? row.nextElementSibling : row.previousElementSibling
    for (let n = 1; neighbour && n <= 3; n++) {
      const lag = Math.sign(delta) * Math.min(5 * n, Math.abs(delta) * 0.08 * n)
      trail.current.push(
        neighbour.animate(
          [{ translate: '0 0' }, { translate: '0 ' + lag + 'px', offset: 0.27 }, { translate: '0 0' }],
          { duration: duration + 45 * n, easing: 'ease-out' },
        ),
      )
      neighbour = delta > 0 ? neighbour.nextElementSibling : neighbour.previousElementSibling
    }
    const scroll = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - then) / duration))
      root.scrollTop = start + delta * (1 - (1 - t) ** 4)
      if (t < 1) frame.current = requestAnimationFrame(scroll)
    }
    frame.current = requestAnimationFrame(scroll)
  }
  useLayoutEffect(() => {
    const root = pane.current
    if (!root) return
    setBrowsing(false)
    const resize = () => {
      if (!timer.current) center(false)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(root)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer.current)
      timer.current = 0
      cancel()
    }
  }, [lines])
  useLayoutEffect(() => {
    if (!timer.current) center(motion)
    return cancel
  }, [active, motion])
  const resume = () => {
    window.clearTimeout(timer.current)
    timer.current = 0
    setBrowsing(false)
    center(motion)
  }
  const browse = () => {
    cancel()
    setBrowsing(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(resume, 3600)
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
    <>
      <div
        ref={pane}
        className={'lyrics' + (browsing ? ' browsing' : '')}
        onWheel={browse}
        onTouchMove={browse}
        onKeyDown={(e) => {
          if (['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(e.key))
            browse()
        }}
      >
        {lines.map((line, i) => {
          const distance = Math.abs(i - active)
          const focus = i === active
          return (
            <button
              key={i}
              className={focus ? 'focus' : distance === 1 ? 'near' : distance === 2 ? 'mid' : ''}
              aria-current={focus ? 'true' : undefined}
              title={'从 ' + time(line.start / 1000) + ' 开始播放'}
              onClick={() => {
                window.clearTimeout(timer.current)
                timer.current = 0
                setBrowsing(false)
                seek(line.start / 1000)
                if (focus) center(motion)
              }}
            >
              {focus && line.words.length > 0 ? <ActiveWords line={line} /> : line.text}
              {line.translation && <small>{line.translation}</small>}
            </button>
          )
        })}
      </div>
      {browsing && (
        <button className="lyric-return" onClick={resume}>
          <AudioLines />
          回到当前歌词
        </button>
      )}
    </>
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

          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 80
          const ctx = canvas.getContext('2d')
          if (!ctx) return
          ctx.drawImage(image, 0, 0, 80, 80)
          const pixels = ctx.getImageData(0, 0, 80, 80).data
          if (Math.abs(image.naturalWidth - image.naturalHeight) <= 2)
            image.style.transform = 'scale(' + coverScale(pixels, 80) + ')'
          let sum = 0,
            r = 0,
            g = 0,
            b = 0
          for (let i = 0; i < pixels.length; i += 16) {
            const [red, green, blue] = [pixels[i], pixels[i + 1], pixels[i + 2]]
            const weight = Math.max(red, green, blue) - Math.min(red, green, blue)
            sum += weight
            r += red * weight
            g += green * weight
            b += blue * weight
          }
          if (sum > 4000)
            image
              .closest<HTMLElement>('.turntable')
              ?.style.setProperty(
                '--record-glow',
                'rgb(' + [r, g, b].map((value) => Math.round(54 + (0.76 * value) / sum)).join(' ') + ')',
              )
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
function RecordView({ src, playing }: { src?: string; playing: boolean }) {
  return (
    <div className="turntable">
      <RecordPulse />
      <button
        className="record"
        title={playing ? '暂停当前歌曲' : '播放当前歌曲'}
        onClick={toggle}
        aria-label={playing ? '暂停当前歌曲' : '播放当前歌曲'}
      >
        <span className="record-spin">
          <Cover src={src} key={src} />
        </span>
        <span className="spindle" aria-hidden />
      </button>
      <ToneArm />
    </div>
  )
}

function PlayerOptions({ close, importFile }: { close: () => void; importFile: () => void }) {
  const track = usePlayer((s) => s.current)
  const volume = usePlayer((s) => s.volume)
  const status = usePlayer((s) => s.status)
  const [action, setAction] = useState<'collect' | 'download'>()
  if (action === 'collect') return <Collect items={[track]} close={close} />
  if (action === 'download' && remote(track)) return <DownloadSheet song={track} close={close} />
  return (
    <Modal title="播放选项" close={close}>
      {status && <p className="hint">{status}</p>}
      <div className="phone-volume">
        <Volume2 />
        <Range label="播放音量" value={volume} change={(v) => prefer({ volume: v })} />
        <small>{Math.round(volume * 100)}%</small>
      </div>
      <div className="sheet-actions">
        <ArtistAction track={track} close={close} />
        {native && <CaptionButton labelled />}
        <button
          className="sheet-action"
          onClick={() => {
            flushSync(close)
            importFile()
          }}
        >
          <FileMusic />
          导入本地歌词
        </button>
        <button className="sheet-action" onClick={() => setAction('collect')}>
          <FolderPlus />
          添加到歌单
        </button>
        {native && remote(track) && (
          <button className="sheet-action" onClick={() => setAction('download')}>
            <Download />
            下载歌曲
          </button>
        )}
      </div>
    </Modal>
  )
}

const qualityName = (value: Quality) => (value === 'hires' ? 'Hi-Res' : value.toUpperCase())

function PlaybackQuality() {
  const preferred = usePlayer((s) => s.quality)
  const actual = usePlayer((s) => s.actualQuality)
  const loading = usePlayer((s) => s.loading)
  const hint = actual && actual !== preferred ? '实际 ' + qualityName(actual) : undefined
  return (
    <label
      className="playback-quality"
      title={'在线音质 · 首选 ' + qualityName(preferred) + (hint ? ' · ' + hint : '')}
    >
      <span>
        {qualityName(preferred)} <ChevronDown aria-hidden />
      </span>
      {hint && <small>{hint}</small>}
      <select
        aria-label="在线音质"
        value={preferred}
        disabled={loading}
        onChange={(event) => {
          const level = qualities.find((q) => q === event.currentTarget.value)
          if (level) quality(level)
        }}
      >
        {qualities.map((level) => (
          <option value={level} key={level}>
            {qualityName(level)}
            {level === actual ? ' · 当前播放' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

const views = [
  { id: 'cover', label: '封面', icon: Disc3 },
  { id: 'lyrics', label: '歌词', icon: MicVocal },
  { id: 'comments', label: '评论', icon: MessageCircle },
  { id: 'queue', label: '队列', icon: ListMusic },
] as const
type View = (typeof views)[number]['id']

function PhoneListening({
  src,
  close,
  root,
}: {
  src?: string
  close: () => void
  root: React.RefObject<HTMLDivElement | null>
}) {
  const t = usePlayer((s) => s.current)
  const playing = usePlayer((s) => s.playing)
  const [panel, setPanel] = useState<View>('cover')
  const [direction, setDirection] = useState<1 | -1>(1)
  const [options, setOptions] = useState(false)
  const index = views.findIndex((view) => view.id === panel)
  const select = (id: View) => {
    if (id === panel) return
    setDirection(views.findIndex((view) => view.id === id) > index ? 1 : -1)
    setPanel(id)
  }
  const input = useRef<HTMLInputElement>(null)
  const pull = usePullDown(root, close)
  const stage = useRef<HTMLDivElement>(null)
  const swipe = useHorizontalSwipe(
    (step) => {
      const next = views[index + step]
      if (next) select(next.id)
    },
    'dialog, input, select, textarea, .artist-line, .playback-quality, .sort-grip, .sorting, [role="slider"]',
    stage,
  )
  const key = keyOf(t)
  const importFile = () => input.current?.click()
  const dismiss = () => setOptions(false)
  const cover = panel === 'cover'
  return (
    <>
      <header className="phone-listening-header">
        <Icon title="收起播放页" onClick={close}>
          <ChevronDown />
        </Icon>
        <div className="player-pull" {...pull}>
          <i />
          <span>
            <Spectrum mini />
            {panel === 'queue'
              ? '播放队列'
              : panel === 'lyrics'
                ? '同步歌词'
                : panel === 'comments'
                  ? '歌曲评论'
                  : playing
                    ? '正在播放'
                    : '已暂停'}
          </span>
        </div>
        <Icon title="播放选项" onClick={() => setOptions(true)}>
          <Ellipsis />
        </Icon>
        <input
          type="file"
          hidden
          ref={input}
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
      </header>
      <div className="phone-stage" ref={stage} data-panel={panel} {...swipe}>
        <div key={panel} className="phone-artwork" data-direction={direction}>
          {cover ? (
            <RecordView key={key} src={src} playing={playing} />
          ) : panel === 'queue' ? (
            <PlayQueue inline />
          ) : (
            <DetailPane key={key} track={t} panel={panel} importFile={importFile} />
          )}
        </div>
        <section className="phone-console" aria-label="播放控制">
          <div className="phone-info">
            {!cover && (
              <button aria-label="回到封面" className="return-art" onClick={() => select('cover')}>
                <Cover src={src} key={src} />
              </button>
            )}
            <div className="record-info" key={key}>
              <h2 className="truncate">{t.title}</h2>
              <p className="artist-line">
                <ArtistLinks track={t} />
                {t.album ? ' · ' + t.album : ''}
              </p>
            </div>
            {remote(t) && <PlaybackQuality />}
          </div>
          <Transport track={t} />
          <div className="phone-modes" role="group" aria-label="播放视图">
            {views.map(({ id, label, icon: Glyph }) => (
              <button key={id} aria-pressed={panel === id} onClick={() => select(id)}>
                <Glyph aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </section>
      </div>
      {options && <PlayerOptions key={key} close={dismiss} importFile={importFile} />}
    </>
  )
}

export function Immersive({ close }: { close: () => void }) {
  const handheld = useHandheld()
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
    const hidden = document.querySelectorAll<HTMLElement>(
      '.shell>.sidebar,.shell>.main,.shell>.dock,.shell>.phone-bottom',
    )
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
      className={'immersive' + (handheld ? ' phone-listening' : '') + (playing ? ' is-playing' : '')}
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
      {handheld ? (
        <PhoneListening src={src} close={close} root={root} />
      ) : (
        <>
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
              {native && <CaptionButton />}
              <WindowControls />
            </div>
          </div>
          <div className="listening-grid">
            <section className="big-disc" aria-label="播放控制">
              <RecordView key={key} src={src} playing={playing} />
              <div className="big-title">
                <div key={key} className="record-info">
                  <h2 className="truncate" title={t.title}>
                    {t.title}
                  </h2>
                  <p className="artist-line" title={t.artist + (t.album ? ' · ' + t.album : '')}>
                    <ArtistLinks track={t} />
                    {t.album && ' · ' + t.album}
                  </p>
                </div>
                {remote(t) && <PlaybackQuality />}
                {native && remote(t) && (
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
        </>
      )}
    </div>
  )
}
