import { Download, FolderOpen, Heart, History, Import, Plus } from 'lucide-react'
import { useState } from 'react'
import { PlaylistRows, usePersonalPlaylists } from './PlaylistRows'
import { Art } from './common'
import { usePlayer } from '../store'
import { moods } from '../core/studio'
import { native, ios } from '../adapters/platform'
import type { Playlist } from '../core/playlist/importer'

function PlaylistCard({ list, go }: { list: Playlist; go: (id: string) => void }) {
  return (
    <button
      type="button"
      className="playlist-card"
      onClick={() => go(list.id)}
      aria-label={'打开歌单 ' + list.title}
    >
      <Art url={list.tracks[0]?.cover} track={list.tracks[0]} />
      <strong>{list.title}</strong>
      <small>{list.tracks.length} 首歌曲</small>
    </button>
  )
}

export function MobileLibrary({
  go,
  modal,
}: {
  go: (id: string) => void
  modal: (value: 'create' | 'import') => void
}) {
  const lists = usePersonalPlaylists()
  const [editing, setEditing] = useState(false)
  const favorites = usePlayer((s) => s.favorites.length)
  const history = usePlayer((s) => s.history.length)
  return (
    <div className="mobile-library">
      <div className="mobile-library-actions">
        <button type="button" onClick={() => go('favorites')}>
          <Heart />
          <span>
            我喜欢的
            <small>{favorites} 首</small>
          </span>
        </button>
        <button type="button" onClick={() => go('history')}>
          <History />
          <span>
            最近播放
            <small>{history} 首</small>
          </span>
        </button>
        <button type="button" onClick={() => go('local')}>
          <FolderOpen />
          <span>
            本地音乐
            <small>本地文件</small>
          </span>
        </button>
        {native && (
          <button type="button" onClick={() => go('downloads')}>
            <Download />
            <span>
              下载管理
              <small>{ios ? '在文件中查看' : '系统下载目录'}</small>
            </span>
          </button>
        )}
      </div>

      <div className="section-heading">
        <h2>我的歌单</h2>
        <div className="library-actions">
          {lists.length > 0 && (
            <button aria-pressed={editing} onClick={() => setEditing(!editing)}>
              {editing ? '完成' : '管理'}
            </button>
          )}
          {!editing && (
            <>
              <button onClick={() => modal('import')}>
                <Import />
                导入
              </button>
              <button onClick={() => modal('create')}>
                <Plus />
                新建
              </button>
            </>
          )}
        </div>
      </div>
      {editing && lists.length > 0 ? (
        <PlaylistRows
          lists={lists}
          go={go}
          onDeleted={() => {
            if (lists.length === 1) setEditing(false)
          }}
        />
      ) : lists.length > 0 ? (
        <div className="playlist-grid">
          {lists.map((list) => (
            <PlaylistCard key={list.id} list={list} go={go} />
          ))}
        </div>
      ) : (
        <button className="playlist-add" onClick={() => modal('import')}>
          <Import />
          粘贴分享链接，导入你的第一张歌单
        </button>
      )}
      <div className="section-heading">
        <h2>精选歌单</h2>
      </div>
      <div className="playlist-grid">
        {moods.map((list) => (
          <PlaylistCard key={list.id} list={list} go={go} />
        ))}
      </div>
    </div>
  )
}
