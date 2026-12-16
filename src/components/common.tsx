import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Download,
  MessageCircle,
  Heart,
  ExternalLink,
  Music2,
  Play,
  FolderPlus,
  MinusCircle,
  ListPlus,
  X,
  AudioLines,
  GripVertical,
  Pause,
  Ellipsis,
} from 'lucide-react'
import { useRowSort } from './useRowSort'
import { CommentsDialog } from './SongComments'
import { DownloadSheet } from './Downloads'
import { media, native } from '../adapters/platform'
import { enqueue, like, liked, official, play, toggle, usePlayer } from '../store'
import { Collect } from './CollectionDialogs'
import { visit } from '../accounts'
import { displayPlatform } from '../core/playlist/mixed'
import { keyOf, remote, type SongMeta, type Track } from '../core/source-engine/types'
export function time(s: number) {
  const seconds = Number.isFinite(s) ? Math.max(0, Math.round(s)) : 0
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
export function Icon({
  title,
  children,
  onClick,
  className = '',
  disabled = false,
}: {
  title: string
  children: ReactNode
  onClick: () => void
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={'icon ' + className}
      onClick={onClick}
      title={title}
      aria-label={title}
    >
      {children}
    </button>
  )
}
export function useCover(url?: string, visible = true) {
  const online = url?.startsWith('https://') ?? false
  const { data } = useQuery({
    queryKey: ['cover', url],
    queryFn: () => media(url ?? '', true),
    enabled: online && visible,
    staleTime: 1800000,
    gcTime: 120000,
    retry: false,
  })
  const [result, set] = useState<{ url?: string; src: string }>()
  useEffect(() => {
    if (!data) return
    const src = URL.createObjectURL(data)
    set({ url, src })
    return () => URL.revokeObjectURL(src)
  }, [data, url])
  return online
    ? result?.url === url
      ? result?.src
      : undefined
    : url?.startsWith('/') && !url.startsWith('//')
      ? url
      : undefined
}
// Songs saved without artwork (older search results, imported lists) look up
// their cover from the platform once they scroll into view.
export function useTrackCover(track?: Track, visible = true) {
  const stored = track?.cover
  const missing = !!track && !stored && remote(track)
  const { data } = useQuery({
    queryKey: ['track-cover', track ? keyOf(track) : ''],
    queryFn: () => official.cover(track as SongMeta),
    enabled: missing && visible,
    staleTime: 24 * 3600000,
    gcTime: 24 * 3600000,
    retry: 1,
  })
  return stored || data || undefined
}
export function Art({
  url,
  track,
  className = '',
}: {
  url?: string
  track?: Track
  className?: string
}) {
  const root = useRef<HTMLSpanElement>(null)
  const [visible, set] = useState(false)
  const [failed, fail] = useState<string>()
  const resolved = useTrackCover(track, visible)
  const src = useCover(url || resolved, visible)
  useEffect(() => {
    if (!root.current || visible) return
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) set(true)
    })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [visible])
  return (
    <span ref={root} className={'art ' + className}>
      {src && src !== failed ? (
        <img
          draggable={false}
          src={src}
          alt=""
          onError={() => fail(src)}
          style={{ objectPosition: src === '/moon.jpg' ? '81% center' : 'center' }}
        />
      ) : (
        <Music2 />
      )}
    </span>
  )
}
export function Favorite({ track }: { track: Track }) {
  const active = usePlayer((s) => liked(track, s.favorites))
  return (
    <Icon
      title={active ? '取消喜欢' : '喜欢'}
      className={'favorite-button' + (active ? ' loved' : '')}
      onClick={() => like(track)}
    >
      <Heart fill={active ? 'currentColor' : 'none'} />
    </Icon>
  )
}
export function TrackList({
  items,
  rank = false,
  grouped = false,
  reorder,
  remove,
}: {
  items: Track[]
  rank?: boolean
  grouped?: boolean
  reorder?: (from: number, to: number) => void
  remove?: (t: Track) => void
}) {
  const sortable = reorder && items.length > 1 ? reorder : undefined
  const sorting = useRowSort(items, sortable)
  const resolving = usePlayer((s) => s.resolving),
    via = usePlayer((s) => s.via),
    status = usePlayer((s) => s.status)
  const showVip = items.some((t) => t.vip && remote(t))
  const plugins = usePlayer((s) => s.plugins),
    disabled = usePlayer((s) => s.disabled)
  const lxPlatforms = new Set(
    plugins.flatMap(({ meta }) =>
      meta.protocol === 'lx' && !disabled.includes(meta.id) ? meta.supportedPlatforms : [],
    ),
  )
  const showSite = items.some((t) => t.vip && remote(t) && lxPlatforms.has(t.platform))
  const [comments, viewComments] = useState<SongMeta>()
  const [download, selectDownload] = useState<SongMeta>()
  const [collect, set] = useState<Track>()
  const [more, setMore] = useState<Track>()
  const current = usePlayer((s) => s.current),
    playing = usePlayer((s) => s.playing)
  if (!items.length)
    return (
      <div className="empty">
        <Music2 />
        暂无歌曲
      </div>
    )
  return (
    <div className={sortable ? 'songs sortable' : 'songs'} {...sorting}>
      {items.map((t, i) => {
        const isCurrent = keyOf(t) === keyOf(current)
        const live = isCurrent && playing
        const pending = resolving?.id === keyOf(t)
        const viaLX = remote(t) && lxPlatforms.has(t.platform)
        const playRow = () => (isCurrent ? toggle() : void play(t, items))
        const siteTitle = '在' + displayPlatform(t) + '官方网页使用会员权益播放'
        return (
          <div
            key={sortable ? keyOf(t) : keyOf(t) + i}
            data-sort-index={sortable ? i : undefined}
            className={'song ' + (isCurrent ? 'current' : '')}
          >
            {sortable && (
              <span className="sort-grip song-grip" title="拖动排序，按 Esc 取消" aria-hidden>
                <GripVertical />
              </span>
            )}
            <button
              className="song-main"
              onClick={playRow}
              aria-label={(live ? '暂停 ' : '播放 ') + t.title}
            >
              {rank && <span className="rank">{i + 1}</span>}
              <span className="relative">
                <Art url={t.cover} track={t} />
                <span className="song-play">
                  {live ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
                </span>
              </span>
              <span className="song-label">
                <strong className="truncate">{t.title}</strong>
                {!grouped && remote(t) && (
                  <small className="origin" title="歌曲所属曲库">
                    {displayPlatform(t)}
                  </small>
                )}
                {pending ? (
                  <small className="via">{resolving.label}</small>
                ) : isCurrent && via ? (
                  <small className="via" title={'播放音源 · ' + status}>
                    {via}
                  </small>
                ) : null}
                {live && <AudioLines size={16} />}
              </span>
              <span className="truncate singer">{t.artist}</span>
              <span className="truncate album">{t.album || '单曲'}</span>
            </button>
            {showVip && (
              <span className={'vip-slot' + (showSite ? ' has-site' : '')}>
                {t.vip && remote(t) && (
                  <>
                    <button
                      className="vip"
                      title={viaLX ? (live ? '暂停播放' : '优先使用洛雪音源播放') : siteTitle}
                      aria-label={
                        viaLX
                          ? (live ? '暂停 VIP 歌曲 ' : '优先使用洛雪播放 VIP 歌曲 ') + t.title
                          : siteTitle
                      }
                      onClick={viaLX ? playRow : () => void visit(t.platform, t.id)}
                    >
                      VIP
                    </button>
                    {viaLX && (
                      <button
                        className="vip-site"
                        title={siteTitle}
                        aria-label={siteTitle}
                        onClick={() => void visit(t.platform, t.id)}
                      >
                        <ExternalLink size={14} />
                      </button>
                    )}
                  </>
                )}
              </span>
            )}
            {native && remote(t) && (
              <Icon
                title={'查看评论 ' + t.title}
                className="comments-button"
                onClick={() => viewComments(t)}
              >
                <MessageCircle />
              </Icon>
            )}
            <Favorite track={t} />
            {native && remote(t) && (
              <Icon
                className="download-button"
                title={'下载 ' + t.title}
                onClick={() => selectDownload(t)}
              >
                <Download />
              </Icon>
            )}
            <Icon title="添加到歌单" className="collect-button" onClick={() => set(t)}>
              <FolderPlus />
            </Icon>
            {remove && (
              <Icon title="从歌单移除" className="remove-button" onClick={() => remove(t)}>
                <MinusCircle />
              </Icon>
            )}
            <span className="song-time">{t.duration ? time(t.duration) : '–:–'}</span>
            <Icon title="加入队列" className="queue-button" onClick={() => enqueue(t)}>
              <ListPlus />
            </Icon>
            <Icon title="更多操作" className="song-more" onClick={() => setMore(t)}>
              <Ellipsis />
            </Icon>
          </div>
        )
      })}
      {comments && <CommentsDialog song={comments} close={() => viewComments(undefined)} />}
      {download && <DownloadSheet song={download} close={() => selectDownload(undefined)} />}
      {collect && <Collect items={[collect]} close={() => set(undefined)} />}
      {more && (
        <SongActions track={more} items={items} remove={remove} close={() => setMore(undefined)} />
      )}
    </div>
  )
}

// Touch layouts keep one "more" button per row and open the remaining row
// actions in a sheet, so every action stays reachable without crowding the row.
export function SongActions({
  track,
  items,
  remove,
  removeLabel = '从歌单移除',
  close,
}: {
  track: Track
  items: Track[]
  remove?: (t: Track) => void
  removeLabel?: string
  close: () => void
}) {
  const [comments, viewComments] = useState<SongMeta>()
  const [download, selectDownload] = useState<SongMeta>()
  const [collect, set] = useState<Track>()
  const current = usePlayer((s) => s.current),
    playing = usePlayer((s) => s.playing)
  const meta = remote(track) ? track : undefined
  const live = playing && keyOf(track) === keyOf(current)
  const run = (action: () => void) => () => {
    close()
    action()
  }
  return (
    <>
      <Modal title="歌曲操作" close={close}>
        <div className="sheet-song">
          <Art url={track.cover} track={track} />
          <div className="min-w-0">
            <strong className="truncate block">{track.title}</strong>
            <small className="truncate block">
              {track.artist}
              {track.album ? ' · ' + track.album : ''}
            </small>
          </div>
        </div>
        <div className="sheet-actions">
          <button
            className="sheet-action"
            onClick={run(() =>
              keyOf(track) === keyOf(current) ? toggle() : void play(track, items),
            )}
          >
            {live ? <Pause /> : <Play />}
            {live ? '暂停' : '播放'}
          </button>
          <button className="sheet-action" onClick={run(() => enqueue(track))}>
            <ListPlus />
            加入队列
          </button>
          <button className="sheet-action" onClick={run(() => set(track))}>
            <FolderPlus />
            添加到歌单
          </button>
          {native && meta && (
            <>
              <button className="sheet-action" onClick={run(() => selectDownload(meta))}>
                <Download />
                下载
              </button>
              <button className="sheet-action" onClick={run(() => viewComments(meta))}>
                <MessageCircle />
                查看评论
              </button>
              <button
                className="sheet-action"
                onClick={run(() => void visit(meta.platform, meta.id))}
              >
                <ExternalLink />
                {displayPlatform(track) + '官方网页'}
              </button>
            </>
          )}
          {remove && (
            <button className="sheet-action danger" onClick={run(() => remove(track))}>
              <MinusCircle />
              {removeLabel}
            </button>
          )}
        </div>
      </Modal>
      {comments && <CommentsDialog song={comments} close={() => viewComments(undefined)} />}
      {download && <DownloadSheet song={download} close={() => selectDownload(undefined)} />}
      {collect && <Collect items={[collect]} close={() => set(undefined)} />}
    </>
  )
}

export function Modal({
  title,
  close,
  children,
  wide = false,
  toolbar,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  toolbar?: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pulled = useRef(0)
  useEffect(() => {
    const d = dialog.current
    d?.showModal()
    return () => d?.close()
  }, [])
  // Touch layouts present the dialog as a bottom sheet: pulling its handle down dismisses it.
  const pull = (y: number) => {
    const d = dialog.current
    if (!d) return
    const move = (e: PointerEvent) => {
      pulled.current = Math.max(0, e.clientY - y)
      d.style.transition = 'none'
      d.style.translate = pulled.current + 'px'
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      d.style.transition = 'translate 0.26s var(--settle)'
      d.style.translate = ''
      if (pulled.current > 90) close()
      pulled.current = 0
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
  return (
    <dialog
      ref={dialog}
      className={'glass modal ' + (wide ? 'wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) {
          const r = dialog.current.getBoundingClientRect()
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            close()
        }
      }}
    >
      <span className="sheet-handle" onPointerDown={(e) => pull(e.clientY)} aria-hidden />
      <header>
        <h2>{title}</h2>
        <Icon title="关闭" onClick={close}>
          <X />
        </Icon>
      </header>
      {toolbar && <div className="modal-toolbar">{toolbar}</div>}
      <div className="modal-body">{children}</div>
    </dialog>
  )
}
export function Range({
  label,
  max = 1,
  step = 0.01,
  value,
  change,
}: {
  label: string
  max?: number
  step?: number
  value: number
  change: (n: number) => void
}) {
  return (
    <input
      type="range"
      min={0}
      max={max || 1}
      step={step}
      value={value}
      title={label}
      aria-label={label}
      onChange={(e) => change(Number(e.target.value))}
      style={{ '--fill': Math.min(100, (100 * value) / (max || 1)) + '%' } as CSSProperties}
    />
  )
}
