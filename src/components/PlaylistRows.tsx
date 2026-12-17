import { useMemo, useState } from 'react'
import { GripVertical, Trash2 } from 'lucide-react'
import { deletePlaylist, movePlaylist, notify, usePlayer } from '../store'
import { message } from '../core/source-engine/types'
import type { Playlist } from '../core/playlist/importer'
import { Art, Icon, Modal } from './common'
import { useRowSort } from './useRowSort'

export function usePersonalPlaylists() {
  const playlists = usePlayer((s) => s.playlists)
  return useMemo(() => playlists.filter((list) => list.id !== 'local'), [playlists])
}

export function PlaylistRows({
  lists,
  page,
  go,
  onDeleted,
}: {
  lists: Playlist[]
  page?: string
  go: (id: string) => void
  onDeleted?: (id: string) => void
}) {
  const sort = useRowSort(lists, movePlaylist)
  const [target, setTarget] = useState<Playlist>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => {
    if (!busy) setTarget(undefined)
  }
  async function remove() {
    if (!target || busy) return
    setBusy(true)
    try {
      await deletePlaylist(target.id)
      setTarget(undefined)
      onDeleted?.(target.id)
      notify('已从音乐库删除「' + target.title + '」')
    } catch (cause) {
      setError(message(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="playlist-rows" {...sort}>
        {lists.map((list, index) => (
          <div
            key={list.id}
            className={'playlist-row' + (page === list.id ? ' selected' : '')}
            data-sort-index={index}
          >
            <button
              type="button"
              className="playlist-main"
              title={list.title + (lists.length > 1 ? ' · 拖动或按 Alt + ↑ / ↓ 排序' : '')}
              aria-current={page === list.id ? 'page' : undefined}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onKeyDown={(event) => {
                if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
                event.preventDefault()
                event.stopPropagation()
                movePlaylist(index, index + (event.key === 'ArrowUp' ? -1 : 1))
              }}
              onClick={() => go(list.id)}
            >
              <Art url={list.tracks[0]?.cover} track={list.tracks[0]} />
              <span className="truncate">{list.title}</span>
            </button>
            <Icon
              title={'删除歌单「' + list.title + '」'}
              className="playlist-trash"
              onClick={() => {
                setError('')
                setTarget(list)
              }}
            >
              <Trash2 />
            </Icon>
            {lists.length > 1 && (
              <span className="sort-grip playlist-grip" title="拖动排序" aria-hidden>
                <GripVertical />
              </span>
            )}
          </div>
        ))}
      </div>
      {target && (
        <Modal title="删除歌单" close={close}>
          <p className="playlist-confirm">确认从本机删除「{target.title}」吗？</p>
          <p className="hint">
            {target.id.startsWith('mix:') ? '删除后无法撤销。' : '平台上的原歌单不受影响。'}
            歌曲文件和当前播放队列都会保留。
            {target.id.startsWith('sync:') && '此歌单将停止自动同步，可通过手动同步重新导入。'}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button className="sub" disabled={busy} onClick={close}>
              取消
            </button>
            <button className="primary playlist-delete" disabled={busy} onClick={remove}>
              <Trash2 />
              {busy ? '正在删除' : '删除歌单'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
