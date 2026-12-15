import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { Line } from '../core/source-engine/types'

export const captionView = isTauri() && getCurrentWindow().label === 'desktop-lyrics'
export type CaptionMode = 'off' | 'open' | 'locked'
export interface CaptionFrame {
  key: string
  title: string
  subtitle: string
  line?: Line
  position: number
  locked: boolean
  motion: boolean
}
export type CaptionRequest = 'ready' | 'lock' | 'hide' | 'closed'
export const captionChannel = () => new BroadcastChannel('lumemusic-desktop-lyrics')
export function captionWindow(action: 'show' | 'hide' | 'lock' | 'unlock') {
  return invoke<void>('caption_window', { action })
}
