import { ArrowUpCircle, ExternalLink, LoaderCircle } from 'lucide-react'
import { Modal } from './common'
import { applyUpdate, closeUpdate, useUpdate } from '../update'
import { openLink } from '../adapters/update'
import { notify } from '../store'
import { desktop, ios } from '../adapters/platform'

const size = (bytes: number) =>
  bytes >= 1048576
    ? (bytes / 1048576).toFixed(1) + ' MB'
    : Math.max(1, Math.round(bytes / 1024)) + ' KB'

export function UpdatePrompt() {
  const open = useUpdate((s) => s.open),
    phase = useUpdate((s) => s.phase),
    info = useUpdate((s) => s.info),
    error = useUpdate((s) => s.error),
    received = useUpdate((s) => s.received),
    total = useUpdate((s) => s.total)
  if (!open || !info) return null
  const percent = total > 0 ? Math.min(100, Math.round((100 * received) / total)) : 0
  return (
    <Modal wide title={'发现新版本 v' + info.latest} close={closeUpdate}>
      <p className="hint">
        当前版本 v{info.current}，最新版本 v{info.latest}
        {info.publishedAt ? ' · 发布于 ' + info.publishedAt.slice(0, 10) : ''}
      </p>
      {info.notes && <div className="update-notes">{info.notes}</div>}
      {phase === 'downloading' && (
        <div className="update-status">
          <strong>
            正在从 GitHub 下载安装包 {size(received)} / {size(total)}
          </strong>
          <progress value={received} max={total || 1} />
        </div>
      )}
      {phase === 'installing' && (
        <p className="hint">
          {desktop
            ? '安装包下载完成，正在启动安装程序。LumeMusic 会自动退出，安装完成后重新打开即可。'
            : '安装包下载完成，正在打开系统安装界面，请继续完成安装。'}
        </p>
      )}
      {error && <p className="feedback">{error}</p>}
      {ios ? (
        <>
          <p className="hint">iOS 版需要通过发布页下载并签名安装新版本。</p>
          <div className="actions">
            <button className="primary" onClick={() => void openLink(info.url).catch(notify)}>
              <ExternalLink />
              前往发布页
            </button>
          </div>
        </>
      ) : (
        <div className="actions">
          <button className="sub" onClick={() => void openLink(info.url).catch(notify)}>
            <ExternalLink />
            发布页
          </button>
          <button className="primary" disabled={phase !== 'idle'} onClick={() => void applyUpdate()}>
            {phase === 'idle' ? <ArrowUpCircle /> : <LoaderCircle className="animate-spin" />}
            {phase === 'idle'
              ? error
                ? '重试下载'
                : '下载并安装'
              : phase === 'downloading'
                ? '下载中 ' + percent + '%'
                : '安装中'}
          </button>
        </div>
      )}
    </Modal>
  )
}
