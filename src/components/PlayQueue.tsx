import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  AudioLines,
  Download,
  ExternalLink,
  FolderPlus,
  GripVertical,
  ListMusic,
  MessageCircle,
  X,
} from 'lucide-react'
import { Art, Favorite, Icon, Modal, time } from './common'
import { CommentsDialog } from './SongComments'
import { DownloadSheet } from './Downloads'
import { Collect } from './CollectionDialogs'
import { desktop, native } from '../adapters/platform'
import { visit } from '../accounts'
import { clearQueue, play, removeFromQueue, reorderQueue, state, toggle, usePlayer } from '../store'
import { keyOf, remote, type SongMeta, type Track } from '../core/source-engine/types'
import { displayPlatform } from '../core/playlist/mixed'

type Press = {
  key: string
  pointerId: number
  startX: number
  startY: number
  timer: number
  element: HTMLElement
  mouse: boolean
}
type Drag = { key: string; pointerId: number; element: HTMLElement }

const LONG_PRESS = 420

export function PlayQueue({ close }: { close: () => void }) {
  const queue = usePlayer((s) => s.queue)
  const current = usePlayer((s) => s.current)
  const playing = usePlayer((s) => s.playing)
  const plugins = usePlayer((s) => s.plugins)
  const disabled = usePlayer((s) => s.disabled)
  const lxPlatforms = new Set(
    plugins.flatMap(({ meta }) =>
      meta.protocol === 'lx' && !disabled.includes(meta.id) ? meta.supportedPlatforms : [],
    ),
  )
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [confirmClear, setConfirmClear] = useState(false)
  const [dragging, setDragging] = useState<string>()
  const [pressing, setPressing] = useState(false)
  const [comments, setComments] = useState<SongMeta>()
  const [download, setDownload] = useState<SongMeta>()
  const [collect, setCollect] = useState<Track>()
  const list = useRef<HTMLDivElement>(null)
  const press = useRef<Press | undefined>(undefined)
  const drag = useRef<Drag | undefined>(undefined)
  const suppressClick = useRef(false)

  useEffect(() => {
    setSelected((keys) => {
      if (!keys.size) return keys
      const alive = new Set(queue.map(keyOf))
      const next = new Set([...keys].filter((key) => alive.has(key)))
      return next.size === keys.size ? keys : next
    })
    if (!queue.length) {
      setSelecting(false)
      setConfirmClear(false)
    }
  }, [queue])

  useEffect(
    () => () => {
      if (press.current) window.clearTimeout(press.current.timer)
      press.current = undefined
      drag.current = undefined
    },
    [],
  )

  const startDrag = (key: string, pointerId: number, element: HTMLElement, touch: boolean) => {
    if (drag.current) return
    const pending = press.current
    if (pending) window.clearTimeout(pending.timer)
    press.current = undefined
    setPressing(false)
    try {
      element.setPointerCapture(pointerId)
    } catch {
      // Pointer capture is only a robustness aid; window listeners still track the drag.
    }
    drag.current = { key, pointerId, element }
    suppressClick.current = true
    setDragging(key)
    if (touch) navigator.vibrate?.(8)
  }

  useEffect(() => {
    if (!pressing) return
    const move = (event: PointerEvent) => {
      const pending = press.current
      if (!pending || event.pointerId !== pending.pointerId) return
      const distance = Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY)
      if (pending.mouse) {
        if (distance > 4) startDrag(pending.key, pending.pointerId, pending.element, false)
      } else if (distance > 8) {
        window.clearTimeout(pending.timer)
        press.current = undefined
        setPressing(false)
      }
    }
    const finish = (event: PointerEvent) => {
      const pending = press.current
      if (!pending || event.pointerId !== pending.pointerId) return
      window.clearTimeout(pending.timer)
      press.current = undefined
      setPressing(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [pressing])

  useEffect(() => {
    if (!dragging) return
    const move = (event: PointerEvent) => {
      const active = drag.current
      if (!active || event.pointerId !== active.pointerId) return
      event.preventDefault()
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-queue-key]') ?? [])]
      if (!rows.length) return
      let target = rows.findIndex((row) => {
        const rect = row.getBoundingClientRect()
        return event.clientY < rect.top + rect.height / 2
      })
      if (target < 0) target = rows.length
      const items = state().queue
      const from = items.findIndex((item) => keyOf(item) === active.key)
      if (from < 0) return
      if (from < target) target -= 1
      if (target !== from) reorderQueue(from, target)
      const scroller = list.current?.closest<HTMLElement>('.modal-body')
      if (scroller) {
        const rect = scroller.getBoundingClientRect()
        if (event.clientY < rect.top + 48) scroller.scrollTop -= 12
        else if (event.clientY > rect.bottom - 48) scroller.scrollTop += 12
      }
    }
    const finish = (event: PointerEvent) => {
      const active = drag.current
      if (!active || event.pointerId !== active.pointerId) return
      try {
        if (active.element.hasPointerCapture(event.pointerId))
          active.element.releasePointerCapture(event.pointerId)
      } catch {
        // The element may already be gone after a queue update.
      }
      drag.current = undefined
      setDragging(undefined)
      window.setTimeout(() => {
        suppressClick.current = false
      }, 300)
    }
    const blockTouch = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault()
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    document.addEventListener('touchmove', blockTouch, { passive: false })
    document.body.classList.add('queue-reordering')
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      document.removeEventListener('touchmove', blockTouch)
      document.body.classList.remove('queue-reordering')
    }
  }, [dragging])

  const select = (key: string) => {
    setSelected((keys) => {
      const next = new Set(keys)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
    setConfirmClear(false)
  }
  const startSelecting = () => {
    setSelecting(true)
    setSelected(new Set())
    setConfirmClear(false)
  }
  const toggleAll = () => {
    setSelected(selected.size === queue.length ? new Set() : new Set(queue.map((item) => keyOf(item))))
  }
  const removeSelected = () => {
    if (!selected.size) return
    const all = queue.every((item) => selected.has(keyOf(item)))
    removeFromQueue([...selected])
    setSelected(new Set())
    setConfirmClear(false)
    if (all) setSelecting(false)
  }
  const clear = () => {
    clearQueue()
    setSelected(new Set())
    setSelecting(false)
    setConfirmClear(false)
  }
  const pressDown = (event: ReactPointerEvent<HTMLDivElement>, key: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const target = event.target as Element
    if (target.closest('.queue-actions, .queue-select')) return
    if (press.current || drag.current || state().queue.length < 2) return
    suppressClick.current = false
    const element = event.currentTarget
    const pointerId = event.pointerId
    const touch = event.pointerType !== 'mouse'
    if (target.closest('.queue-grip')) {
      startDrag(key, pointerId, element, touch)
      return
    }
    const timer = window.setTimeout(() => {
      const pending = press.current
      if (!pending || pending.key !== key || pending.pointerId !== pointerId) return
      startDrag(key, pointerId, element, touch)
    }, LONG_PRESS)
    press.current = {
      key,
      pointerId,
      startX: event.clientX,
      startY: event.clientY,
      timer,
      element,
      mouse: !touch,
    }
    setPressing(true)
  }
  const activate = (item: Track, isCurrent: boolean) => {
    if (selecting) {
      select(keyOf(item))
      return
    }
    if (isCurrent) toggle()
    else void play(item, state().queue)
  }
  const playRow = (event: ReactMouseEvent<HTMLButtonElement>, item: Track, isCurrent: boolean) => {
    if (suppressClick.current) {
      suppressClick.current = false
      event.preventDefault()
      return
    }
    activate(item, isCurrent)
  }
  const activateVip = (item: SongMeta, isCurrent: boolean, viaLX: boolean) => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (viaLX) activate(item, isCurrent)
    else void visit(item.platform, item.id)
  }
  const remove = (item: Track) => {
    removeFromQueue([keyOf(item)])
  }
  const allSelected = queue.length > 0 && selected.size === queue.length
  const toolbar =
    queue.length > 0 ? (
      <>
        <span className="queue-hint">
          {selecting ? (
            '已选 ' + selected.size + ' / ' + queue.length
          ) : (
            <>
              <GripVertical />
              长按歌曲或拖动左侧手柄排序
            </>
          )}
        </span>
        {selecting ? (
          <>
            <button className="sub" onClick={toggleAll}>
              {allSelected ? '取消全选' : '全选'}
            </button>
            <button className="sub danger" disabled={!selected.size} onClick={removeSelected}>
              移除所选{selected.size ? ' (' + selected.size + ')' : ''}
            </button>
            <button className="sub" onClick={stopSelecting}>
              完成
            </button>
          </>
        ) : (
          <>
            <button className="sub" onClick={startSelecting}>
              批量管理
            </button>
            {confirmClear ? (
              <>
                <button className="sub danger" onClick={clear}>
                  确认清空
                </button>
                <button className="sub" onClick={() => setConfirmClear(false)}>
                  取消
                </button>
              </>
            ) : (
              <button className="sub danger" onClick={() => setConfirmClear(true)}>
                清空队列
              </button>
            )}
          </>
        )}
      </>
    ) : undefined

  return (
    <Modal wide title={'播放队列 · ' + queue.length} close={close} toolbar={toolbar}>
      {queue.length ? (
        <div className="queue-list" ref={list}>
          {queue.map((item, index) => {
            const key = keyOf(item)
            const isCurrent = key === keyOf(current)
            const live = isCurrent && playing
            const chosen = selected.has(key)
            const remoteTrack = remote(item) ? item : undefined
            const viaLX = !!remoteTrack && lxPlatforms.has(remoteTrack.platform)
            const siteTitle = '在' + displayPlatform(item) + '官方网页使用会员权益播放'
            return (
              <div
                key={key}
                data-queue-key={key}
                className={
                  'queue-row' +
                  (isCurrent ? ' current' : '') +
                  (chosen ? ' selected' : '') +
                  (dragging === key ? ' dragging' : '')
                }
                onPointerDown={(event) => pressDown(event, key)}
                onContextMenu={(event) => event.preventDefault()}
              >
                {selecting ? (
                  <span className="queue-leading">
                    <input
                      className="queue-select"
                      type="checkbox"
                      checked={chosen}
                      aria-label={(chosen ? '取消选择 ' : '选择 ') + item.title}
                      onChange={() => select(key)}
                    />
                  </span>
                ) : (
                  <span className="queue-leading queue-grip" aria-hidden="true" title="拖动排序">
                    <GripVertical />
                  </span>
                )}
                <button
                  className="queue-main"
                  type="button"
                  onClick={(event) => playRow(event, item, isCurrent)}
                  aria-label={
                    selecting
                      ? (chosen ? '取消选择 ' : '选择 ') + item.title
                      : (live ? '暂停 ' : '播放 ') + item.title
                  }
                >
                  <span className={'queue-index' + (live ? ' live' : '')}>
                    {isCurrent ? <AudioLines /> : index + 1}
                  </span>
                  <Art url={item.cover} track={item} />
                  <span className="queue-label">
                    <strong className="truncate">{item.title}</strong>
                    <small className="truncate">
                      {item.artist}
                      {item.album ? ' · ' + item.album : ''}
                      {remote(item) ? ' · ' + displayPlatform(item) : ''}
                    </small>
                  </span>
                  <span className="queue-duration">{item.duration ? time(item.duration) : '–:–'}</span>
                </button>
                {!selecting && (
                  <span className="queue-actions">
                    {item.vip && remoteTrack && (
                      <span className={'vip-slot' + (viaLX ? ' has-site' : '')}>
                        <button
                          className="vip"
                          title={viaLX ? (live ? '暂停播放' : '优先使用洛雪音源播放') : siteTitle}
                          aria-label={
                            viaLX
                              ? (live ? '暂停 VIP 歌曲 ' : '优先使用洛雪播放 VIP 歌曲 ') + item.title
                              : siteTitle
                          }
                          onClick={() => activateVip(remoteTrack, isCurrent, viaLX)}
                        >
                          VIP
                        </button>
                        {viaLX && (
                          <button
                            className="vip-site"
                            title={siteTitle}
                            aria-label={siteTitle}
                            onClick={() => void visit(remoteTrack.platform, remoteTrack.id)}
                          >
                            <ExternalLink size={14} />
                          </button>
                        )}
                      </span>
                    )}
                    {native && remoteTrack && (
                      <Icon
                        title={'查看评论 ' + item.title}
                        className="queue-extra comments-button"
                        onClick={() => setComments(remoteTrack)}
                      >
                        <MessageCircle />
                      </Icon>
                    )}
                    <span className="queue-extra">
                      <Favorite track={item} />
                    </span>
                    {desktop && remoteTrack && (
                      <Icon
                        className="queue-extra download-button"
                        title={'下载 ' + item.title}
                        onClick={() => setDownload(remoteTrack)}
                      >
                        <Download />
                      </Icon>
                    )}
                    <Icon
                      title="添加到歌单"
                      className="queue-collect collect-button"
                      onClick={() => setCollect(item)}
                    >
                      <FolderPlus />
                    </Icon>
                    <Icon
                      title={'从播放队列移除 ' + item.title}
                      className="queue-remove"
                      onClick={() => remove(item)}
                    >
                      <X />
                    </Icon>
                  </span>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="empty">
          <ListMusic />
          播放队列为空
        </div>
      )}
      {comments && <CommentsDialog song={comments} close={() => setComments(undefined)} />}
      {download && <DownloadSheet song={download} close={() => setDownload(undefined)} />}
      {collect && <Collect items={[collect]} close={() => setCollect(undefined)} />}
    </Modal>
  )
}
