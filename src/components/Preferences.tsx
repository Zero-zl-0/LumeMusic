import { useState } from 'react'
import { CloudAccount } from './CloudAccount'
import { CircleUserRound, ExternalLink, RefreshCw, UserRound } from 'lucide-react'
import { Modal, Range, Icon } from './common'
import { notify, usePlayer, prefer, quality } from '../store'
import { useSites, scan, visit } from '../accounts'
import { desktop, ios, mobile, native, openPlaybackSettings } from '../adapters/platform'
import { openLink, updateSourceHint } from '../adapters/update'
import { names, platforms, qualities } from '../core/source-engine/types'
import { checkForUpdate, useUpdate } from '../update'
import { ShortcutSettings } from './ShortcutSettings'
import { SourceManagerContent } from './SourceManagerModal'
import { LogViewer } from './LogViewer'
import { UpdateSourceTabs } from './UpdateSourceTabs'
const author = 'https://github.com/Zero-zl-0'
const repository = 'https://github.com/Zero-zl-0/LumeMusic'
export function About({ close }: { close: () => void }) {
  const link = (url: string) => void openLink(url).catch(notify)
  return (
    <Modal title="关于作者" close={close}>
      <div className="about">
        <img src="/mark.svg" alt="" />
        <div>
          <strong>Zero-zl-0</strong>
          <small>LumeMusic 的作者 · 版本 {__APP_VERSION__}</small>
        </div>
      </div>
      <p className="hint">
        LumeMusic 是一个 Windows
        首发的跨平台聚合播放器，支持在线检索、洛雪音源、本地音乐与歌单管理。项目在 GitHub
        开源，欢迎反馈问题和建议。
      </p>
      <div className="actions">
        <button className="sub" onClick={() => link(author)}>
          <CircleUserRound />
          GitHub 主页
        </button>
        <button className="primary" onClick={() => link(repository)}>
          <ExternalLink />
          项目仓库
        </button>
      </div>
    </Modal>
  )
}
function Toggle({ label, on, toggle }: { label: string; on: boolean; toggle: () => void }) {
  return (
    <div className="option">
      {label}
      <button role="switch" className="switch" aria-label={label} aria-checked={on} onClick={toggle} />
    </div>
  )
}
export function AccountSettings() {
  const sessions = useSites(),
    sync = usePlayer((s) => s.autoSync)
  return (
    <>
      <CloudAccount />
      <h3>音乐平台</h3>
      <p className="hint">
        {native
          ? '在官方网页中登录或退出账号。登录后「发现音乐」会显示头像和账号推荐。进入「歌单」并保持网页打开，可同步平台允许读取的歌单。若平台未提供专属歌单，播放器会根据本次登录同步的收藏生成推荐。'
          : '请在 LumeMusic 客户端登录各平台。'}
      </p>
      <Toggle label="自动同步网页可见歌单" on={sync} toggle={() => prefer({ autoSync: !sync })} />
      {platforms.map((p, i) => {
        const account = sessions[p]
        return (
          <div key={p} className="provider account">
            <span className={'provider-logo p' + i}>{['网', 'Q', 'K', '酷'][i]}</span>
            <div className="grow min-w-0">
              <div className="account-name">
                <strong>{names[p]}</strong>
                {account?.logged === true && <span className="status-pill ok">已登录</span>}
                {account?.logged === false && <span className="status-pill">未登录</span>}
              </div>
              <small>{account?.summary ?? '登录和会员状态由官方网页管理'}</small>
            </div>
            {account?.open && (
              <Icon title="同步可见歌单" disabled={account.busy} onClick={() => void scan(p, true)}>
                <RefreshCw className={account.busy ? 'animate-spin' : ''} />
              </Icon>
            )}
            <button className="sub" disabled={!native} onClick={() => void visit(p)}>
              {account?.open ? '我的音乐' : '网页登录'}
              <ExternalLink />
            </button>
          </div>
        )
      })}
      <p className="hint">
        点击歌曲旁的 VIP
        标识可前往对应平台播放。可用时长和音质由平台依据当前登录账号决定。登录信息不会提供给自定义音源。
      </p>
    </>
  )
}
export function Accounts({ close }: { close: () => void }) {
  return (
    <Modal title="账号与同步" close={close} wide>
      <AccountSettings />
    </Modal>
  )
}
export function Settings({
  close,
  accounts,
  about,
}: {
  close: () => void
  accounts: () => void
  about: () => void
}) {
  const updating = useUpdate((s) => s.checking)
  const [section, setSection] = useState<'general' | 'sources' | 'logs'>('general')
  const light = usePlayer((s) => s.light),
    fade = usePlayer((s) => s.crossfade),
    level = usePlayer((s) => s.quality),
    loadingAudio = usePlayer((s) => s.loading),
    motion = usePlayer((s) => s.motion),
    tray = usePlayer((s) => s.closeToTray),
    record = usePlayer((s) => s.record),
    recordSearch = usePlayer((s) => s.recordSearch),
    lxOnly = usePlayer((s) => s.lxOnly),
    lxVipOnly = usePlayer((s) => s.lxVipOnly),
    fallback = usePlayer((s) => s.fallback),
    volume = usePlayer((s) => s.volume),
    sync = usePlayer((s) => s.autoSync),
    autoUpdate = usePlayer((s) => s.autoUpdate)
  const sections = [
    { id: 'general', label: '常规' },
    { id: 'sources', label: '账号与音源' },
    { id: 'logs', label: '运行日志' },
  ] as const
  const tabs = (
    <div className="settings-tabs" role="tablist" aria-label="设置分类">
      {sections
        .filter((item) => mobile || item.id !== 'sources')
        .map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            aria-selected={section === id}
            className={section === id ? 'chosen' : ''}
            onClick={(event) => {
              event.currentTarget.closest('dialog')?.querySelector('.modal-body')?.scrollTo(0, 0)
              setSection(id)
            }}
          >
            {label}
          </button>
        ))}
    </div>
  )
  return (
    <Modal title="设置" close={close} wide toolbar={tabs}>
      {section === 'logs' ? (
        <LogViewer />
      ) : (
        <div className="options" key={section}>
          {mobile && section === 'sources' ? (
            <>
              <AccountSettings />
              <h3>音源</h3>
              <SourceManagerContent />
            </>
          ) : (
            <>
              <h3>{desktop ? '外观与窗口' : '外观'}</h3>
              <Toggle label="浅色模式" on={light} toggle={() => prefer({ light: !light })} />
              <Toggle
                label="界面动效与音乐律动"
                on={motion}
                toggle={() => prefer({ motion: !motion })}
              />
              {desktop && (
                <Toggle
                  label="关闭主窗口时隐藏到托盘"
                  on={tray}
                  toggle={() => prefer({ closeToTray: !tray })}
                />
              )}
              <h3>播放</h3>
              <div className="option">
                在线音质
                <div className="tabs">
                  {qualities.map((q) => (
                    <button
                      key={q}
                      disabled={loadingAudio}
                      className={q === level ? 'chosen' : ''}
                      onClick={() => quality(q)}
                    >
                      {q === 'hires' ? 'Hi-Res' : q.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="option">
                播放音量
                <div className="level">
                  <Range label="播放音量" value={volume} change={(v) => prefer({ volume: v })} />
                  <small>{Math.round(volume * 100)}%</small>
                </div>
              </div>
              <div className="option">
                交叉淡化
                <div className="level">
                  <Range
                    label="交叉淡化"
                    value={fade}
                    max={6}
                    step={0.5}
                    change={(v) => prefer({ crossfade: v })}
                  />
                  <small>{fade} 秒</small>
                </div>
              </div>
              <Toggle
                label="播放失败时自动跨平台换源"
                on={fallback}
                toggle={() => prefer({ fallback: !fallback })}
              />
              <Toggle
                label="在线歌曲仅使用洛雪音源播放"
                on={lxOnly}
                toggle={() => prefer({ lxOnly: !lxOnly })}
              />
              <Toggle
                label="仅播放 VIP 歌曲时使用洛雪音源解析"
                on={lxVipOnly}
                toggle={() => prefer({ lxVipOnly: !lxVipOnly })}
              />
              {!mobile && <ShortcutSettings />}
              {mobile && !ios && (
                <>
                  <div className="option">
                    后台播放
                    <button className="sub" onClick={() => void openPlaybackSettings().catch(notify)}>
                      系统设置
                      <ExternalLink />
                    </button>
                  </div>
                  <p className="hint">
                    锁屏后音乐中断或看不到播放控件时，可在应用信息中检查电池用量限制和通知权限。
                  </p>
                </>
              )}
              <h3>资料库与账号</h3>
              <Toggle
                label="记录搜索历史"
                on={recordSearch}
                toggle={() => prefer({ recordSearch: !recordSearch })}
              />
              <Toggle label="记录播放历史" on={record} toggle={() => prefer({ record: !record })} />
                {(native || import.meta.env.DEV) && !mobile && (
                <>
                  <Toggle
                    label="自动同步网页可见歌单"
                    on={sync}
                    toggle={() => prefer({ autoSync: !sync })}
                  />
                  <button className="sub" onClick={accounts}>
                    <UserRound />
                    账号与同步
                  </button>
                </>
              )}
              <h3>版本与关于</h3>
              <div className="option">
                更新源
                <UpdateSourceTabs />
              </div>
              <small className="update-source-hint">{updateSourceHint}</small>
              {mobile && !ios && (
                <Toggle
                  label="启动时发现新版本自动下载并安装"
                  on={autoUpdate}
                  toggle={() => prefer({ autoUpdate: !autoUpdate })}
                />
              )}
              <div className="update-links">
                <button
                  className="sub"
                  disabled={updating}
                  onClick={() => void checkForUpdate(true)}
                  title="从 GitHub 检查是否有新版本"
                >
                  <RefreshCw className={updating ? 'animate-spin' : ''} />
                  {updating ? '正在检查更新' : '检查更新'}
                </button>
                <button className="sub" onClick={about} title="查看作者信息">
                  <CircleUserRound />
                  关于作者
                </button>
              </div>
              <small className="version">LumeMusic {__APP_VERSION__}</small>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
