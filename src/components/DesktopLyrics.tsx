import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { GripHorizontal, LockOpen, X } from 'lucide-react'
import { captionChannel, type CaptionFrame } from '../adapters/captions'
import { LyricText } from './LyricText'

export function DesktopLyrics() {
  const [frame, setFrame] = useState<CaptionFrame>()
  const bus = useRef<BroadcastChannel | null>(null)
  const text = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const channel = captionChannel()
    bus.current = channel
    channel.onmessage = ({ data }: MessageEvent<CaptionFrame>) => setFrame(data)
    channel.postMessage('ready')
    const closed = () => channel.postMessage('closed')
    window.addEventListener('pagehide', closed)
    return () => {
      window.removeEventListener('pagehide', closed)
      channel.close()
      bus.current = null
    }
  }, [])
  useLayoutEffect(() => {
    const el = text.current
    if (!el) return
    const fit = () => {
      let size = Math.min(36, Math.max(22, Math.floor(el.clientWidth / 19)))
      el.style.fontSize = size + 'px'
      while (size > 16 && el.scrollHeight > 89) {
        size -= 2
        el.style.fontSize = size + 'px'
      }
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [frame?.key, frame?.line?.text, frame?.title])
  if (!frame) return null
  return (
    <div
      className={
        'caption-float' + (frame.locked ? ' locked' : '') + (frame.motion ? '' : ' static-motion')
      }
      data-tauri-drag-region
    >
      {!frame.locked && (
        <div className="caption-toolbar" data-tauri-drag-region>
          <GripHorizontal aria-hidden />
          <button
            title="锁定歌词，鼠标穿透"
            aria-label="锁定桌面歌词"
            onClick={() => bus.current?.postMessage('lock')}
          >
            <LockOpen />
          </button>
          <button
            title="关闭桌面歌词"
            aria-label="关闭桌面歌词"
            onClick={() => bus.current?.postMessage('hide')}
          >
            <X />
          </button>
        </div>
      )}
      <div className="caption-copy" key={frame.key}>
        <div ref={text} className="caption-primary">
          {frame.line ? <LyricText line={frame.line} position={frame.position} /> : frame.title}
        </div>
        {frame.subtitle && <div className="caption-secondary">{frame.subtitle}</div>}
      </div>
    </div>
  )
}
