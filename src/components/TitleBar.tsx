import { SearchBar } from './SearchBar'
import {
  UserRound,
  ChevronLeft,
  ChevronRight,
  Import,
  Sun,
  Moon,
  Minus,
  Square,
  X,
  PanelBottomClose,
} from 'lucide-react'
import { desktop, windowCommand } from '../adapters/platform'
import { notify, prefer, usePlayer } from '../store'
import { Icon } from './common'
import type { Navigation } from './Sidebar'
export function TitleBar({
  go,
  modal,
  page,
  back,
  forward,
}: Navigation & { back?: () => void; forward?: () => void }) {
  const light = usePlayer((s) => s.light)
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="arrows">
        <Icon title="后退" disabled={!back} onClick={() => back?.()}>
          <ChevronLeft />
        </Icon>
        <Icon title="前进" disabled={!forward} onClick={() => forward?.()}>
          <ChevronRight />
        </Icon>
      </div>
      <SearchBar page={page} go={go} />
      <div className="grow h-full" data-tauri-drag-region />
      <button className="import-btn" onClick={() => modal('import')}>
        <Import />
        <span className="import-label">导入歌单</span>
      </button>
      <Icon title="平台账号" className="accounts-btn" onClick={() => modal('accounts')}>
        <UserRound />
      </Icon>
      <Icon title={light ? '深色模式' : '浅色模式'} onClick={() => prefer({ light: !light })}>
        {light ? <Moon /> : <Sun />}
      </Icon>
      <WindowControls />
    </header>
  )
}

export function WindowControls() {
  const tray = usePlayer((s) => s.closeToTray)
  return (
    <>
      {' '}
      {desktop && (
        <div className="windows">
          <Icon title="隐藏到托盘" onClick={() => void windowCommand('hide').catch(notify)}>
            <PanelBottomClose />
          </Icon>
          <Icon title="最小化" onClick={() => void windowCommand('minimize').catch(notify)}>
            <Minus />
          </Icon>
          <Icon title="最大化或还原" onClick={() => void windowCommand('toggleMaximize').catch(notify)}>
            <Square />
          </Icon>
          <Icon
            title={tray ? '关闭到托盘' : '退出'}
            className="close"
            onClick={() => void windowCommand(tray ? 'hide' : 'close').catch(notify)}
          >
            <X />
          </Icon>
        </div>
      )}
    </>
  )
}
