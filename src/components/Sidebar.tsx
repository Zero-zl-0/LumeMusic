import {
  Download,
  Compass,
  ChartNoAxesColumn,
  Heart,
  History,
  FolderOpen,
  Plus,
  AudioLines,
  Settings,
  ListMusic,
} from 'lucide-react'
import { native } from '../adapters/platform'
import { pending, useJobs } from '../downloads'
import { PlaylistRows, usePersonalPlaylists } from './PlaylistRows'
import { moods } from '../core/studio'
import { Art, Icon } from './common'
export type Overlay =
  'sources' | 'import' | 'settings' | 'queue' | 'lyrics' | 'create' | 'accounts' | 'about' | null
export type Navigation = { page: string; go: (value: string) => void; modal: (v: Overlay) => void }
export function Sidebar({
  page,
  go,
  modal,
  onDeleted,
}: Navigation & { onDeleted: (id: string) => void }) {
  const count = useJobs((s) => s.items.filter(pending).length)
  const lists = usePersonalPlaylists()
  const link = (id: string, IconType: typeof Heart, label: string) => (
    <button className={'nav ' + (page === id ? 'selected' : '')} onClick={() => go(id)}>
      <IconType />
      {label}
    </button>
  )
  return (
    <aside className="glass sidebar">
      <button className="brand" onClick={() => go('home')}>
        <img src="/mark.svg" alt="" />
        LumeMusic
      </button>
      <div className="side-scroll">
        {link('home', Compass, '发现音乐')}
        {link('charts', ChartNoAxesColumn, '排行榜')}
        <h4>我的音乐</h4>
        {link('favorites', Heart, '我喜欢的')}
        {link('history', History, '最近播放')}
        {link('local', FolderOpen, '本地音乐')}
        {native && (
          <button
            className={'nav ' + (page === 'downloads' ? 'selected' : '')}
            onClick={() => go('downloads')}
          >
            <Download />
            下载管理{count > 0 && <span className="tag">{count}</span>}
          </button>
        )}
        <h4>
          我的歌单
          <Icon title="新建歌单" onClick={() => modal('create')}>
            <Plus />
          </Icon>
        </h4>
        <PlaylistRows lists={lists} page={page} go={go} onDeleted={onDeleted} />
        <h4>精选歌单</h4>
        {[moods[7], moods[6], moods[9]].map((p) => (
          <button
            key={p.id}
            className={'nav mini ' + (page === p.id ? 'selected' : '')}
            onClick={() => go(p.id)}
          >
            <Art url={p.tracks[0]?.cover} track={p.tracks[0]} />
            <span className="truncate">{p.title}</span>
          </button>
        ))}
      </div>
      <div className="side-foot">
        <button className="nav" onClick={() => modal('sources')}>
          <AudioLines />
          音源管理
        </button>
        <button className="nav" title="设置" onClick={() => modal('settings')}>
          <Settings />
          设置
        </button>
      </div>
      <div className="mobile-nav">
        {link('home', Compass, '发现')}
        {link('charts', ChartNoAxesColumn, '榜单')}
        {link('favorites', Heart, '喜欢')}
        {link('library', ListMusic, '歌单')}
        <button onClick={() => modal('settings')}>
          <Settings />
          设置
        </button>
      </div>
    </aside>
  )
}
