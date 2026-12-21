import { useMemo } from 'react'
import { ArrowUpCircle, CheckCircle2, ExternalLink, LoaderCircle, Sparkles } from 'lucide-react'
import { Modal } from './common'
import { applyUpdate, closeUpdate, useUpdate } from '../update'
import { openLink, updateSourceHint, type UpdateInfo } from '../adapters/update'
import { releaseBlocks } from '../core/release-notes'
import { notify, usePlayer } from '../store'
import { desktop, ios } from '../adapters/platform'
import { UpdateSourceTabs } from './UpdateSourceTabs'

const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'

function ReleaseNotes({ info }: { info: UpdateInfo }) {
  const blocks = useMemo(() => {
    const remote = releaseBlocks(info.notes)
    if (remote.length || info.latest !== __APP_VERSION__) return remote
    return releaseBlocks(__APP_RELEASE_NOTES__)
  }, [info.latest, info.notes])
  const published = new Date(info.publishedAt)
  return (
    <section className="release-card" aria-label="更新内容">
      <div className="release-heading">
        <h3>
          <Sparkles aria-hidden />
          更新内容
        </h3>
        {Number.isFinite(published.getTime()) && (
          <time dateTime={info.publishedAt}>{published.toLocaleDateString('zh-CN')} 发布</time>
        )}
      </div>
      <div className="update-notes" tabIndex={0} role="region" aria-label={`v${info.latest} 更新说明`}>
        {blocks.length === 0 && <p>此版本暂未提供更新说明，可前往发布页查看详情。</p>}
        {blocks.map(({ kind, lines }, index) => {
          if (kind === 'heading') return <h4 key={index}>{lines[0]}</h4>
          if (kind === 'paragraph') return <p key={index}>{lines[0]}</p>
          return (
            <ul key={index}>
              {lines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )
        })}
      </div>
    </section>
  )
}

export function UpdatePrompt() {
  const open = useUpdate((s) => s.open),
    phase = useUpdate((s) => s.phase),
    info = useUpdate((s) => s.info),
    error = useUpdate((s) => s.error),
    received = useUpdate((s) => s.received),
    total = useUpdate((s) => s.total)
  const source = usePlayer((s) => s.updateSource)
  if (!open || !info) return null
  const canDownload = info.available && !!info.asset
  const sameVersion = info.current === info.latest
  const title = info.available ? '发现新版本' : sameVersion ? '已是最新版本' : '版本信息'
  const percent = total > 0 ? Math.min(100, Math.round((100 * received) / total)) : 0
  return (
    <Modal wide title={title} close={closeUpdate}>
      <div className="release-version">
        {sameVersion && <CheckCircle2 aria-hidden />}
        {sameVersion ? '当前版本' : '最新发布'} <strong>v{info.latest}</strong>
        {!sameVersion && <span>当前 v{info.current}</span>}
        {canDownload && info.asset && info.asset.size > 0 && <span>{size(info.asset.size)}</span>}
      </div>
      <ReleaseNotes info={info} />
      {info.available && !info.asset && (
        <p className="hint">{info.message || '此版本暂未提供当前平台的安装包。'}</p>
      )}
      {canDownload && phase === 'idle' && (
        <>
          <div className="option">
            更新源
            <UpdateSourceTabs onSwitch={() => useUpdate.setState({ error: undefined })} />
          </div>
          {source === 'mirror' && <p className="hint">{updateSourceHint}</p>}
        </>
      )}
      {ios && canDownload && (
        <p className="hint">
          iOS 版会把 IPA 下载并保存到「文件」App 的 LumeMusic 文件夹，再使用
          AltStore、轻松签等签名工具签名后安装。未签名的 IPA 无法直接安装到真机。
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
        {!canDownload ? (
          <button className="primary" onClick={closeUpdate}>
            知道了
          </button>
        ) : (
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
        )}
      </div>
    </Modal>
  )
}
