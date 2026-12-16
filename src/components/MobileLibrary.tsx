import { Download, FolderOpen, Heart, History, ListMusic, Plus } from 'lucide-react'
import { Art } from './common'
import { usePlayer } from '../store'
import { moods } from '../core/studio'
import { native } from '../adapters/platform'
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
  modal: (value: 'create') => void
}) {
  const lists = usePlayer((s) => s.playlists).filter((list) => list.id !== 'local')
  const favorites = usePlayer((s) => s.favorites.length)
  const history = usePlayer((s) => s.history.length)
  return (
    <div className="mobile-library">
      <div className="library-head">
        <div>
          <h1>歌单</h1>
          <p>我的歌单与默认精选歌单</p>
        </div>
        <button className="primary" onClick={() => modal('create')}>
          <Plus />
          新建歌单
        </button>
      </div>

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
              <small>系统下载目录</small>
            </span>
          </button>
        )}
      </div>

      <div className="section-heading">
        <h2>我的歌单</h2>
        <button className="plain" onClick={() => modal('create')}>
          <Plus />
          新建
        </button>
      </div>
      <div className="playlist-grid">
        {lists.map((list) => (
          <PlaylistCard key={list.id} list={list} go={go} />
        ))}
        {!lists.length && (
          <button type="button" className="playlist-card playlist-add" onClick={() => modal('create')}>
            <span className="playlist-add-icon">
              <ListMusic />
            </span>
            <strong>新建歌单</strong>
            <small>创建自己的歌单</small>
          </button>
        )}
      </div>

      <div className="section-heading">
        <h2>默认歌单</h2>
        <span className="playlist-default-note">开箱即听的精选歌单</span>
      </div>
      <div className="playlist-grid">
        {moods.map((list) => (
          <PlaylistCard key={list.id} list={list} go={go} />
        ))}
      </div>
    </div>
  )
}
