import { Channel, invoke } from '@tauri-apps/api/core'
import type { Progress, SaveAudio, SavedFile } from '../core/downloads'
import { desktop } from './platform'

export const directory = (open = false) => invoke<string>('download_directory', { open })

export const saveAudio: SaveAudio = async ({ id, song, quality }, url, signal, report) => {
  signal.throwIfAborted()
  if (!desktop) throw new Error('请在 Windows 客户端中下载')
  const progress = new Channel<Progress>()
  let active = true
  progress.onmessage = (p) => {
    if (!active) return
    if (signal.aborted) cancel()
    else report(p)
  }
  const cancel = () => {
    void invoke('cancel_download', { id }).catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await invoke<SavedFile>('download_audio', {
      request: { id, url, title: song.title, artist: song.artist, duration: song.duration, quality },
      progress,
    })
  } finally {
    active = false
    signal.removeEventListener('abort', cancel)
  }
}
