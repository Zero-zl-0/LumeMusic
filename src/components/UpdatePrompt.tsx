import { ArrowUpCircle, ExternalLink, LoaderCircle } from 'lucide-react'
import { Modal } from './common'
import { applyUpdate, closeUpdate, useUpdate } from '../update'
import { openLink, updateSourceHint } from '../adapters/update'
import { notify, usePlayer } from '../store'
import { desktop, ios } from '../adapters/platform'
import { UpdateSourceTabs } from './UpdateSourceTabs'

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
  const source = usePlayer((s) => s.updateSource)
  if (!open || !info) return null
  const percent = total > 0 ? Math.min(100, Math.round((100 * received) / total)) : 0
  return (
    <Modal wide title={'发现新版本 v' + info.latest} close={closeUpdate}>
      <p className="hint">
        当前版本 v{info.current}，最新版本 v{info.latest}
        {info.publishedAt ? ' · 发布于 ' + info.publishedAt.slice(0, 10) : ''}
      </p>
      {info.notes && <div className="update-notes">{info.notes}</div>}
      <div className="option">
        更新源
        <UpdateSourceTabs onSwitch={() => useUpdate.setState({ error: undefined })} />
      </div>
      {source === 'mirror' && <p className="hint">{updateSourceHint}</p>}
      {ios && (
        <p className="hint">
          iOS 版会把 IPA 下载并保存到「文件」App 的 LumeMusic 文件夹，再使用 AltStore、轻松签等签名工具签名后安装。未签名的
          IPA 无法直接安装到真机。
        </p>
      )}
      {phase === 'downloading' && (
        <div className="update-status">
          <strong>
            {source === 'mirror' ? '正在从 GitHub 镜像下载安装包 ' : '正在从 GitHub 下载安装包 '}
            {size(received)} / {size(total)}
          </strong>
          <progress value={received} max={total || 1} />
        </div>
      )}
      {phase === 'installing' && (
        <p className="hint">
          {ios
            ? '正在把 IPA 保存到「文件」App 的 LumeMusic 文件夹…'
            : desktop
              ? '安装包下载完成，正在启动安装程序。LumeMusic 会自动退出，安装完成后重新打开即可。'
              : '安装包下载完成，正在打开系统安装界面，请继续完成安装。'}
        </p>
      )}
      {error && <p className="feedback">{error}</p>}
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
              : ios
                ? '下载 IPA'
                : '下载并安装'
            : phase === 'downloading'
              ? '下载中 ' + percent + '%'
              : ios
                ? '保存中'
                : '安装中'}
        </button>
      </div>
    </Modal>
  )
}
