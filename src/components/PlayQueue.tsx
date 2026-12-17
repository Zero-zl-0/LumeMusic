import { useEffect, useState } from 'react'
import { useRowSort } from './useRowSort'
import {
  AudioLines,
  Download,
  ExternalLink,
  FolderPlus,
  GripVertical,
  ListMusic,
  MessageCircle,
  X,
  Ellipsis,
} from 'lucide-react'
import { Art, Favorite, Icon, Modal, SongActions, time } from './common'
import { CommentsDialog } from './SongComments'
import { DownloadSheet } from './Downloads'
import { Collect } from './CollectionDialogs'
import { native } from '../adapters/platform'
import { visit } from '../accounts'
import { clearQueue, play, removeFromQueue, reorderQueue, state, toggle, usePlayer } from '../store'
import { keyOf, remote, type SongMeta, type Track } from '../core/source-engine/types'
import { displayPlatform } from '../core/playlist/mixed'

type QueueProps = { inline: true } | { inline?: false; close: () => void }
export function PlayQueue(props: QueueProps) {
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
  const sorting = useRowSort(queue, selecting ? undefined : reorderQueue)
  const listRef = sorting.ref
  useEffect(() => {
    const list = listRef.current
    if (!list?.closest('.handheld')) return
    const frame = requestAnimationFrame(() => {
      const row = list.querySelector<HTMLElement>('.queue-row.current')
      const scroller = list.closest<HTMLElement>('.modal-body')
      if (row && scroller)
        scroller.scrollTop = Math.max(0, row.offsetTop - (scroller.clientHeight - row.offsetHeight) / 2)
    })
    return () => cancelAnimationFrame(frame)
  }, [listRef])
  const [comments, setComments] = useState<SongMeta>()
  const [download, setDownload] = useState<SongMeta>()
  const [collect, setCollect] = useState<Track>()
  const [more, setMore] = useState<Track>()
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
  const activate = (item: Track, isCurrent: boolean) => {
    if (selecting) {
      select(keyOf(item))
      return
    }
    if (isCurrent) toggle()
    else void play(item, state().queue)
  }
  const activateVip = (item: SongMeta, isCurrent: boolean, viaLX: boolean) => {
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
              拖动左侧手柄排序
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

  const content = (
    <>
      {queue.length ? (
        <div className="queue-list" {...sorting}>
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
                data-sort-index={index}
                className={'queue-row' + (isCurrent ? ' current' : '') + (chosen ? ' selected' : '')}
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
                  <span
                    className="queue-leading queue-grip sort-grip"
                    aria-hidden="true"
                    title="拖动排序"
                  >
                    <GripVertical />
                  </span>
                )}
                <button
                  className="queue-main"
                  type="button"
                  onClick={() => activate(item, isCurrent)}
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
                    {native && remoteTrack && (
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
                    <Icon title="更多操作" className="song-more" onClick={() => setMore(item)}>
                      <Ellipsis />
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
      {more && (
        <SongActions
          track={more}
          items={queue}
          remove={remove}
          fromQueue
          close={() => setMore(undefined)}
        />
      )}
    </>
  )
  if (props.inline)
    return (
      <section className="inline-queue" aria-label="播放队列">
        {toolbar && (
          <div className="modal-toolbar">
            {!selecting && !confirmClear && <strong>{queue.length} 首</strong>}
            {toolbar}
          </div>
        )}
        <div className="modal-body">{content}</div>
      </section>
    )
  return (
    <Modal wide title={'播放队列 · ' + queue.length} close={props.close} toolbar={toolbar}>
      {content}
    </Modal>
  )
}
