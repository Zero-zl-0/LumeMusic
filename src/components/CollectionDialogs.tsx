import { log } from '../core/diagnostics'
import { useState } from 'react'
import { Check, Plus, Download, Copy, ExternalLink, ListMusic, ArrowRight } from 'lucide-react'
import { Art, Modal } from './common'
import { appendUnique, exportPlan } from '../core/playlist/mixed'
import type { Playlist } from '../core/playlist/importer'
import { message, names, platforms, type Platform, type Track } from '../core/source-engine/types'
import { savePlaylist, state, usePlayer, notify } from '../store'
import { saveText } from '../adapters/sites'
import { visit } from '../accounts'
type Close = { close: () => void }
export function Collect({
  items = [],
  close,
  go,
  edit,
}: { items?: Track[]; go?: (id: string) => void; edit?: Playlist } & Close) {
  const lists = usePlayer((s) => s.playlists).filter((p) => p.id.startsWith('mix:'))
  const [title, setTitle] = useState(edit?.title ?? '')
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false)
  async function commit(list?: Playlist) {
    if (busy) return
    const name = title.trim()
    if (!list && (!name || lists.some((p) => p.id !== edit?.id && p.title === name))) {
      fail('请输入不重复的歌单名称')
      return
    }
    setBusy(true)
    try {
      const current = state().playlists.find((p) => p.id === (list ?? edit)?.id)
      const base = current ?? { id: 'mix:' + crypto.randomUUID(), title: name, tracks: [] }
      const merged = appendUnique({ ...base, title: list ? base.title : name }, items)
      const added = merged.tracks.length - base.tracks.length
      if (!list || added) await savePlaylist(merged)
      close()
      if (!items.length) go?.(merged.id)
      notify(
        !items.length
          ? edit
            ? '已更新歌单名称'
            : '已创建「' + merged.title + '」'
          : added
            ? '已加入「' + merged.title + '」 · ' + added + ' 首'
            : '歌曲已在该歌单中',
      )
    } catch (e) {
      fail(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={edit ? '重命名歌单' : items.length ? '添加到歌单' : '新建歌单'} close={close}>
      <p className="hint">
        {items.length === 1
          ? items[0].title + ' · ' + items[0].artist
          : items.length
            ? '共 ' + items.length + ' 首，自动跳过重复歌曲'
            : '可以在同一歌单中收录各平台歌曲和本地音乐。'}
      </p>
      <form
        className="new-list"
        onSubmit={(e) => {
          e.preventDefault()
          void commit()
        }}
      >
        <label className="field">
          <ListMusic />
          <input
            autoFocus
            value={title}
            maxLength={60}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={edit ? '歌单名称' : '新歌单名称'}
          />
        </label>
        <button className="primary" disabled={!title.trim() || busy}>
          {edit ? <Check /> : <Plus />}
          {edit ? '保存' : items.length ? '新建并加入' : '创建'}
        </button>
      </form>
      {error && <p className="feedback">{error}</p>}
      {!!items.length &&
        lists.map((p) => (
          <button key={p.id} className="choose-list" disabled={busy} onClick={() => void commit(p)}>
            <Art url={p.tracks[0]?.cover} track={p.tracks[0]} />
            <span className="truncate">{p.title}</span>
            <small>{p.tracks.length} 首</small>
            <ArrowRight />
          </button>
        ))}
    </Modal>
  )
}
export function ExportPlaylist({ title, items, close }: { title: string; items: Track[] } & Close) {
  const [platform, choose] = useState<Platform>('netease')
  const [saved, done] = useState(''),
    [error, fail] = useState(''),
    [busy, pending] = useState(false)
  const plan = exportPlan(items, platform)
  async function output(copy: boolean) {
    pending(true)
    fail('')
    done('')
    try {
      if (copy) {
        await navigator.clipboard.writeText(plan.text)
        done('已复制曲目文本')
      } else done(await saveText(title, platform, plan.text))
      log('info', 'library', copy ? '已复制歌单' : '已导出歌单', { platform })
    } catch (e) {
      log('warn', 'library', '导出歌单失败', { platform }, e)
      fail(message(e))
    } finally {
      pending(false)
    }
  }
  return (
    <Modal wide title="导出歌单" close={close}>
      <p className="hint">
        「{title}」 · {items.length} 首。只导出目标平台的曲目，保留原顺序。
      </p>
      <div className="tabs">
        {platforms.map((p) => (
          <button
            key={p}
            disabled={busy}
            className={platform === p ? 'chosen' : ''}
            onClick={() => {
              choose(p)
              done('')
              fail('')
            }}
          >
            {names[p]}
          </button>
        ))}
      </div>
      <div className="export-status">
        <strong>
          {saved ? '已导出' : '可导出'} {plan.eligible.length} 首
        </strong>
        <span>跳过 {plan.skipped.length} 首</span>
      </div>
      {!!plan.skipped.length && (
        <details open className="skipped">
          <summary>跳过的歌曲和原因</summary>
          <div>
            {plan.skipped.map(({ track, reason }, i) => (
              <p key={i}>
                <span className="truncate">
                  {track.title} · {track.artist}
                </span>
                <small>{reason}</small>
              </p>
            ))}
          </div>
        </details>
      )}
      {error && <p className="feedback">{error}</p>}
      {saved && (
        <div role="status" className="feedback">
          {saved}
        </div>
      )}
      <p className="hint">
        导出的 TXT 每行一首「歌曲名 -
        歌手」。请在目标平台的歌单导入功能中粘贴或选择文件，平台账号不会被自动修改。
      </p>
      <div className="actions flex-wrap">
        {saved && (
          <button className="sub" onClick={() => void visit(platform)}>
            <ExternalLink />
            打开平台
          </button>
        )}
        <button
          className="sub"
          disabled={busy || !plan.eligible.length}
          onClick={() => void output(true)}
        >
          <Copy />
          复制文本
        </button>
        <button
          className="primary"
          disabled={busy || !plan.eligible.length}
          onClick={() => void output(false)}
        >
          <Download />
          导出 TXT
        </button>
      </div>
    </Modal>
  )
}
