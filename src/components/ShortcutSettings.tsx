import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Icon } from './common'
import { desktop, mac, setShortcutCapture, suspendShortcuts } from '../adapters/platform'
import { notify, prefer, usePlayer } from '../store'
import {
  formatShortcut,
  shortcutActions,
  shortcutFromKeyboard,
  shortcutLabels,
  type ShortcutAction,
} from '../core/shortcuts'

export function ShortcutSettings() {
  const shortcuts = usePlayer((s) => s.shortcuts)
  const [recording, setRecording] = useState<ShortcutAction>()

  useEffect(() => {
    if (!recording) return
    suspendShortcuts(true)
    const accept = (shortcut: string) => {
      const duplicate = shortcutActions.find(
        (action) => action !== recording && shortcuts[action] === shortcut,
      )
      if (duplicate) {
        notify('该快捷键已用于「' + shortcutLabels[duplicate] + '」')
        return
      }
      prefer({ shortcuts: { ...shortcuts, [recording]: shortcut } })
      setRecording(undefined)
    }
    setShortcutCapture(accept)
    const key = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (
        event.key === 'Escape' &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        setRecording(undefined)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (/^(Control|Shift|Alt|Meta|OS)(Left|Right)$/.test(event.code)) return
      const captured = shortcutFromKeyboard(event)
      if ('error' in captured) {
        notify(captured.error)
        return
      }
      accept(captured.shortcut)
    }
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      setShortcutCapture(undefined)
      suspendShortcuts(false)
    }
  }, [recording, shortcuts])

  return (
    <>
      <h3>快捷键</h3>
      {shortcutActions.map((action) => {
        const value = shortcuts[action] ?? ''
        const active = recording === action
        return (
          <div className="option shortcut-option" key={action}>
            {shortcutLabels[action]}
            <div className="shortcut-controls">
              <button
                type="button"
                className={'shortcut-button' + (active ? ' recording' : value ? '' : ' empty')}
                aria-label={
                  active
                    ? '正在录制' + shortcutLabels[action] + '快捷键，按 Esc 取消'
                    : (value ? '修改' : '设置') + shortcutLabels[action] + '快捷键'
                }
                onClick={() => setRecording(active ? undefined : action)}
              >
                {active ? '请按下快捷键…' : value ? formatShortcut(value, mac) : '未设置'}
              </button>
              {value && !active && (
                <Icon
                  title={'清除' + shortcutLabels[action] + '快捷键'}
                  className="shortcut-clear"
                  onClick={() => prefer({ shortcuts: { ...shortcuts, [action]: '' } })}
                >
                  <X />
                </Icon>
              )}
            </div>
          </div>
        )
      })}
      <p className="hint shortcut-hint">
        {desktop
          ? '桌面端快捷键在窗口失焦时也会全局生效；'
          : '当前平台快捷键仅在应用内获得键盘焦点时生效；'}
        至少包含 Ctrl、Alt 或 Win/Cmd 修饰键。点击后按下组合键，按 Esc 取消。
      </p>
    </>
  )
}
