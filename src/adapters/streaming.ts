import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { requestId } from './request'
import { media, mediaBlob } from './platform'

interface StreamSession {
  url: string
  whole: () => Promise<Blob>
  release: () => void
}

export type AudioInput = Blob | StreamSession

export function releaseInput(input: AudioInput) {
  if (!(input instanceof Blob)) input.release()
}

// An open session belongs to the caller until it is handed to an audio deck.
export async function openAudio(url: string, signal: AbortSignal): Promise<AudioInput> {
  signal.throwIfAborted()
  if (typeof window === 'undefined' || !isTauri()) return media(url, false, 16000)
  const id = requestId()
  let closed = false
  const release = () => {
    if (closed) return
    closed = true
    void invoke('close_audio', { id }).catch(() => undefined)
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    await invoke('open_audio', { id, url })
    signal.throwIfAborted()
    return {
      url: convertFileSrc(id, 'lumeaudio'),
      release,
      whole: async () => mediaBlob(await invoke<ArrayBuffer>('whole_audio', { id })),
    }
  } catch (error) {
    release()
    throw error
  } finally {
    signal.removeEventListener('abort', release)
  }
}
