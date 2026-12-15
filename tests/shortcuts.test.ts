import { describe, expect, it } from 'vitest'
import {
  formatShortcut,
  isReservedShortcut,
  shortcutFromKeyboard,
  type KeyboardLike,
} from '../src/core/shortcuts'

const key = (code: string, modifiers: Partial<KeyboardLike> = {}): KeyboardLike => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...modifiers,
})

describe('自定义快捷键', () => {
  it('生成 Tauri 可识别的修饰键顺序与按键名', () => {
    expect(shortcutFromKeyboard(key('KeyK', { ctrlKey: true, shiftKey: true }))).toEqual({
      shortcut: 'Ctrl+Shift+K',
    })
    expect(shortcutFromKeyboard(key('ArrowLeft', { altKey: true }))).toEqual({
      shortcut: 'Alt+Left',
    })
    expect(shortcutFromKeyboard(key('Space', { metaKey: true }))).toEqual({
      shortcut: 'Meta+Space',
    })
    expect(shortcutFromKeyboard(key('Digit7', { ctrlKey: true }))).toEqual({
      shortcut: 'Ctrl+7',
    })
  })
  it('拒绝缺少主修饰键、AltGr 与未知按键', () => {
    expect(shortcutFromKeyboard(key('KeyA'))).toMatchObject({ error: expect.stringContaining('Ctrl') })
    expect(shortcutFromKeyboard(key('KeyA', { shiftKey: true }))).toHaveProperty('error')
    expect(
      shortcutFromKeyboard(
        key('KeyA', { ctrlKey: true, getModifierState: (name) => name === 'AltGraph' }),
      ),
    ).toHaveProperty('error')
    expect(shortcutFromKeyboard(key('ShiftLeft', { ctrlKey: true }))).toHaveProperty('error')
  })
  it('保留用于聚焦搜索的 Ctrl+K 组合', () => {
    expect(isReservedShortcut('Ctrl+K')).toBe(true)
    expect(isReservedShortcut('Meta+K')).toBe(true)
    expect(isReservedShortcut('Ctrl+Shift+K')).toBe(false)
    expect(isReservedShortcut('Ctrl+Alt+K')).toBe(false)
    expect(shortcutFromKeyboard(key('KeyK', { ctrlKey: true }))).toHaveProperty('error')
  })
  it('格式化展示名称', () => {
    expect(formatShortcut('Ctrl+Shift+K')).toBe('Ctrl + Shift + K')
    expect(formatShortcut('Meta+Left', true)).toBe('Cmd + ←')
    expect(formatShortcut('Alt+Down')).toBe('Alt + ↓')
    expect(formatShortcut('')).toBe('')
  })
})
