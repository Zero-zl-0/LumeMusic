export const shortcutActions = ['play', 'previous', 'next'] as const
export type ShortcutAction = (typeof shortcutActions)[number]
export type Shortcuts = Record<ShortcutAction, string>

export const emptyShortcuts: Shortcuts = { play: '', previous: '', next: '' }
export const shortcutLabels: Record<ShortcutAction, string> = {
  play: '播放/暂停',
  previous: '上一首',
  next: '下一首',
}

export type KeyboardLike = {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  getModifierState?: (key: string) => boolean
}

const specialKeys: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'NumpadEnter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Escape',
  CapsLock: 'CapsLock',
  PrintScreen: 'PrintScreen',
  ScrollLock: 'ScrollLock',
  Pause: 'Pause',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Numpad0: 'Numpad0',
  Numpad1: 'Numpad1',
  Numpad2: 'Numpad2',
  Numpad3: 'Numpad3',
  Numpad4: 'Numpad4',
  Numpad5: 'Numpad5',
  Numpad6: 'Numpad6',
  Numpad7: 'Numpad7',
  Numpad8: 'Numpad8',
  Numpad9: 'Numpad9',
  NumpadMultiply: 'NumpadMultiply',
  NumpadAdd: 'NumpadAdd',
  NumpadSubtract: 'NumpadSubtract',
  NumpadDecimal: 'NumpadDecimal',
  NumpadDivide: 'NumpadDivide',
}

function keyName(code: string) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-2])$/.test(code)) return code
  return specialKeys[code]
}

export function isReservedShortcut(shortcut: string) {
  const parts = shortcut.split('+')
  if (parts.at(-1) !== 'K') return false
  return (
    (parts.includes('Ctrl') || parts.includes('Meta')) &&
    !parts.includes('Alt') &&
    !parts.includes('Shift')
  )
}

export function shortcutFromKeyboard(event: KeyboardLike): { shortcut: string } | { error: string } {
  if (event.getModifierState?.('AltGraph')) return { error: '暂不支持 AltGr 组合键' }
  if (!(event.ctrlKey || event.altKey || event.metaKey))
    return { error: '请至少使用 Ctrl、Alt 或 Win/Cmd 中的一个修饰键' }
  const key = keyName(event.code)
  if (!key) return { error: '这个按键不能用于快捷键，请换一个按键' }
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Meta')
  parts.push(key)
  const shortcut = parts.join('+')
  if (isReservedShortcut(shortcut)) return { error: 'Ctrl + K 已用于聚焦搜索，请换一个快捷键' }
  return { shortcut }
}

const modifierLabels: Record<string, [string, string]> = {
  Ctrl: ['Ctrl', 'Ctrl'],
  Alt: ['Alt', 'Option'],
  Shift: ['Shift', 'Shift'],
  Meta: ['Win', 'Cmd'],
}
const keyLabels: Record<string, string> = {
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
}

export function formatShortcut(shortcut: string, mac = false) {
  if (!shortcut) return ''
  return shortcut
    .split('+')
    .map((part) => modifierLabels[part]?.[mac ? 1 : 0] ?? keyLabels[part] ?? part)
    .join(' + ')
}
