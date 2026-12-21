import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { requestId } from './request'
import { ios, mobile, media, mediaBlob } from './platform'
import { prepareMobile, type NativeInput, type NativeSpec } from './mobile-audio'

interface StreamSession {
  url: string
  whole: () => Promise<Blob>
  release: () => void
}

export type WebInput = Blob | StreamSession
export type AudioInput = WebInput | NativeInput

export function releaseInput(input: AudioInput) {
  if (!(input instanceof Blob)) input.release()
}

// An open session belongs to the caller until it is handed to an audio deck.
export async function openAudio(
  url: string,
  signal: AbortSignal,
  spec?: NativeSpec,
): Promise<AudioInput> {
  signal.throwIfAborted()
  // Track playback stages a native decoder. Raw byte consumers can still
  // request the entire file without creating a playback session.
  if (mobile && spec) return prepareMobile(url, signal, spec)
  if (ios) return media(url, false, 30000, signal)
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
