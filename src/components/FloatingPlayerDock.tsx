import {
  Shuffle,
  SkipBack,
  Play,
  Pause,
  SkipForward,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  ListMusic,
  LoaderCircle,
} from 'lucide-react'
import { move, prefer, seek, toggle, usePlayer } from '../store'
import { Art, Favorite, Icon, Range, time } from './common'
import type { Overlay } from './Sidebar'
function Timeline() {
  const duration = usePlayer((s) => s.duration),
    position = usePlayer((s) => s.position)
  return (
    <div className="timeline">
      <span>{time(position)}</span>
      <Range label="播放进度" value={position} max={duration} change={seek} />
      <span>{time(duration)}</span>
    </div>
  )
}
export function Transport() {
  const playing = usePlayer((s) => s.playing),
    busy = usePlayer((s) => s.loading),
    mode = usePlayer((s) => s.mode)
  return (
    <section className="transport">
      <div className="buttons">
        <Icon
          title="随机播放"
          className={mode === 'shuffle' ? 'active' : ''}
          onClick={() => usePlayer.setState({ mode: mode === 'shuffle' ? 'loop' : 'shuffle' })}
        >
          <Shuffle />
        </Icon>
        <Icon title="上一首" onClick={() => move(-1)}>
          <SkipBack fill="currentColor" />
        </Icon>
        <Icon title={busy ? '取消加载' : playing ? '暂停' : '播放'} className="play" onClick={toggle}>
          {busy ? (
            <LoaderCircle className="animate-spin" />
          ) : playing ? (
            <Pause fill="currentColor" />
          ) : (
            <Play className="ml-0.5" fill="currentColor" />
          )}
        </Icon>
        <Icon title="下一首" onClick={() => move(1)}>
          <SkipForward fill="currentColor" />
        </Icon>
        <Icon
          title={mode === 'repeat' ? '列表循环' : '单曲循环'}
          className={mode === 'repeat' ? 'active' : ''}
          onClick={() => usePlayer.setState({ mode: mode === 'repeat' ? 'loop' : 'repeat' })}
        >
          {mode === 'repeat' ? <Repeat1 /> : <Repeat />}
        </Icon>
      </div>
      <Timeline />
    </section>
  )
}
export function FloatingPlayerDock({ modal }: { modal: (v: Overlay) => void }) {
  const track = usePlayer((s) => s.current),
    status = usePlayer((s) => s.status),
    via = usePlayer((s) => s.via),
    cover = usePlayer((s) => s.cover),
    volume = usePlayer((s) => s.volume),
    playing = usePlayer((s) => s.playing)
  return (
    <footer className={'glass dock ' + (playing ? 'playing' : '')}>
      <div className="now">
        <button title="展开播放页" onClick={() => modal('lyrics')}>
          <Art url={cover || track.cover} />
        </button>
        <button className="text-left min-w-0" onClick={() => modal('lyrics')}>
          <span className="dock-track" title={status ? '播放音源 · ' + status : undefined}>
            <strong className="truncate block">{track.title}</strong>
            {via && <small className="via">{via}</small>}
          </span>
          <span className="truncate block" title={status || undefined}>
            {track.artist}
            {status && ' · ' + status.slice(via.length + 3)}
          </span>
        </button>
        {track.vip && <span className="vip">VIP</span>}
        <Favorite track={track} />
      </div>
      <Transport />
      <div className="tools">
        <div className="volume">
          <Icon
            title={volume ? '静音' : '恢复音量'}
            onClick={() => prefer({ volume: volume ? 0 : 0.68 })}
          >
            {volume ? <Volume2 /> : <VolumeX />}
          </Icon>
          <Range label="音量" value={volume} change={(v) => prefer({ volume: v })} />
        </div>
        <Icon title="歌词" className="lyric-button" onClick={() => modal('lyrics')}>
          词
        </Icon>
        <Icon title="播放队列" onClick={() => modal('queue')}>
          <ListMusic />
        </Icon>
      </div>
    </footer>
  )
}
