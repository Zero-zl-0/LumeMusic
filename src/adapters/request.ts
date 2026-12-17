import { invoke } from '@tauri-apps/api/core'

export function requestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

export async function invokeRequest<T>(
  command: 'http_proxy' | 'media_bytes',
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  if (!signal) return invoke<T>(command, args)
  signal.throwIfAborted()
  const id = requestId()
  const cancel = () => {
    void invoke('cancel_request', { id }).catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await invoke<T>(command, { ...args, requestId: id })
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
