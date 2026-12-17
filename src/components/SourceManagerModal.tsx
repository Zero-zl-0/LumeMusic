import { log } from '../core/diagnostics'
import { useRef, useState } from 'react'
import { Download, RefreshCw, Trash2, FileUp, Activity, Check, Link2 } from 'lucide-react'
import { prefer, install, official, sandbox, sourceLabel, toggleSource, uninstall, usePlayer } from '../store'
import { names, message, type PluginRecord, type ISourcePlugin } from '../core/source-engine/types'
import { Modal, Icon } from './common'
import { native } from '../adapters/platform'
export function SourceManagerContent() {
  const only = usePlayer((s) => s.lxOnly)
  const vipOnly = usePlayer((s) => s.lxVipOnly)
  const file = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState('')
  const [pending, setPending] = useState<PluginRecord>()
  const [statuses, setStatuses] = useState<Record<string, string>>({})
  const plugins = usePlayer((s) => s.plugins),
    disabled = usePlayer((s) => s.disabled)
  const custom = plugins.map((p) => sandbox.bind(p))
  const providers = [
    ...custom.filter((p) => p.meta.protocol === 'lx'),
    ...official.plugins,
    ...custom.filter((p) => p.meta.protocol !== 'lx'),
  ].sort((a, b) => {
    const rank = (source: ISourcePlugin) => {
      const on = !disabled.includes(source.meta.id)
      const kind =
        source.meta.protocol === 'lx' ? 0 : official.plugins.includes(source) ? 2 : 1
      return (on ? 0 : 3) + kind
    }
    return rank(a) - rank(b)
  })
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setNote('')
    try {
      await action()
    } catch (e) {
      log('warn', 'source', '音源操作失败', {}, e)
      setNote(message(e).slice(0, 180))
    } finally {
      setBusy(false)
    }
  }
  const stateEnabled = (id: string) => !disabled.includes(id)
  const check = (source: ISourcePlugin) =>
    run(async () => {
      const id = source.meta.id
      if (!stateEnabled(id)) throw new Error('请先启用该音源')
      let status = '响应正常'
      try {
        if (source.meta.protocol === 'lx') {
          const script = plugins.find((p) => p.meta.id === id)
          if (!script) throw Error('音源不存在')
          if (script.builtin) status = '内置音源，已就绪'
          else {
            await sandbox.inspect(script.code)
            status = 'LX 初始化正常'
          }
        } else await source.search('piano', source.meta.supportedPlatforms[0], 1, 1)
        log('info', 'source', '音源检测通过', { source: sourceLabel(id) })
      } catch (e) {
        log('warn', 'source', '音源检测失败', { source: sourceLabel(id) }, e)
        status = '检测失败'
        setNote(message(e))
      }
      setStatuses((s) => ({ ...s, [id]: status }))
    })
  async function review(record: PluginRecord, original?: PluginRecord) {
    if (original && original.meta.id !== record.meta.id) throw new Error('订阅音源 ID 已变更')
    if (plugins.some((p) => p.meta.id === record.meta.id && p.builtin))
      throw new Error('该音源为软件内置音源，不能覆盖')
    if (plugins.some((p) => p.hash === record.hash)) setNote('已是当前版本')
    else setPending(record)
  }
  return (
    <>
      <p className="hint">
        {native
          ? (only
              ? '已开启仅用 LX 播放：在线歌曲只会通过已启用的洛雪音源解析。'
              : vipOnly
                ? '仅 VIP 歌曲会在已启用洛雪音源时优先通过 LX 解析；普通歌曲直接使用平台公开音源。'
                : '在线歌曲会在已启用洛雪音源时优先通过 LX 解析。') +
            '旁边的外链按钮可打开官方歌曲页。'
          : '当前为浏览器预览，平台联网和订阅下载需要原生客户端。'}
      </p>
      <div className="option source-policy">
        <div>
          <strong>仅用 LX 播放在线歌曲</strong>
          <small>{only ? '没有可用的 LX 地址时停止播放' : 'LX 不可用时自动切换至平台音源'}</small>
        </div>
        <button
          role="switch"
          className="switch"
          aria-label="仅用 LX 播放在线歌曲"
          aria-checked={only}
          onClick={() => prefer({ lxOnly: !only })}
        />
      </div>
      <p className="hint">
        支持洛雪 LX Music 和 LumeMusic 的 .js 文件。LX 检测仅验证脚本初始化。内置音源可启用或停用，不能删除或覆盖。
      </p>
      <div className="fields">
        <input
          ref={file}
          hidden
          type="file"
          accept=".js"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void run(async () => review(await sandbox.local(f)))
          }}
        />
        <button className="sub" disabled={busy} onClick={() => file.current?.click()}>
          <FileUp />
          本地脚本
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => review(await sandbox.download(url)))
          }}
        >
          <label className="field">
            <Link2 />
            <input
              placeholder="HTTPS 脚本地址"
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <button className="primary" disabled={busy}>
            <Download />
            导入
          </button>
        </form>
      </div>
      {pending && (
        <div className="review">
          <strong>
            {pending.meta.protocol === 'lx' ? 'LX Music · ' : ''}
            {pending.meta.name} · {pending.meta.version}
          </strong>
          <p>{[pending.meta.author, pending.meta.homepage].filter(Boolean).join(' · ')}</p>
          <p>
            {pending.meta.supportedPlatforms.map((p) => names[p]).join('、')} ·{' '}
            {pending.meta.qualities.join(' / ')}
          </p>
          <p>SHA-256 {pending.hash}</p>
          <p>
            脚本可向公网请求数据，并接收搜索词和歌曲信息。仅启用可信来源。
            {plugins.find((p) => p.meta.id === pending.meta.id) ? '将替换同 ID 的旧版本。' : ''}
          </p>
          <button className="sub" onClick={() => setPending(undefined)}>
            取消
          </button>{' '}
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await install(pending)
                setPending(undefined)
                setUrl('')
                setNote('音源已保存')
              })
            }
          >
            <Check />
            确认导入
          </button>
        </div>
      )}
      {(busy || note) && <div className="feedback">{busy ? '正在校验…' : note}</div>}
      {providers.map((s) => {
        const i = official.plugins.indexOf(s)
        const id = s.meta.id,
          entry = plugins.find((x) => x.meta.id === id)
        const on = !disabled.includes(id)
        return (
          <div key={id} className="provider">
            <span className={'provider-logo p' + i}>
              {['网', 'Q', 'K', '酷'][i] ?? s.meta.name.slice(0, 1)}
            </span>
            <div className="grow min-w-0">
              <strong>
                {s.meta.name}
                {entry?.builtin && <span className="tag">内置</span>}
                {s.meta.protocol === 'lx' && (
                  <span className="tag lx">
                    {on
                      ? only
                        ? 'LX · 已启用'
                        : vipOnly
                          ? 'LX · VIP 优先'
                          : 'LX · 优先'
                      : 'LX · 已停用'}
                  </span>
                )}
              </strong>
              <small>
                {statuses[id] ?? (entry ? s.meta.author + ' · ' + s.meta.version : '内置 · 公开网页')} ·{' '}
                {s.meta.qualities.join(' / ')}
                {s.meta.protocol === 'lx' &&
                  ' · ' + s.meta.supportedPlatforms.map((p) => names[p]).join('、')}
              </small>
            </div>
            {entry?.subscription && (
              <Icon
                title="检查更新"
                onClick={() =>
                  void run(async () => review(await sandbox.download(entry.subscription ?? ''), entry))
                }
              >
                <RefreshCw />
              </Icon>
            )}
            {entry && !entry.builtin && (
              <Icon title="删除自定义音源" onClick={() => void run(() => uninstall(id))}>
                <Trash2 />
              </Icon>
            )}
            <Icon title="状态检测" disabled={busy || !on} onClick={() => void check(s)}>
              <Activity />
            </Icon>
            <button
              className="switch"
              role="switch"
              aria-label={s.meta.name}
              aria-checked={on}
              onClick={() => toggleSource(id)}
            />
          </div>
        )
      })}
    </>
  )
}

export function SourceManagerModal({ close }: { close: () => void }) {
  return (
    <Modal title="音源管理" close={close} wide>
      <SourceManagerContent />
    </Modal>
  )
}
