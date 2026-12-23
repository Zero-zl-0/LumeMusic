import { log } from '../core/diagnostics'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Import } from 'lucide-react'
import { Modal } from './common'
import { http, native } from '../adapters/platform'
import { importPlaylist, PlaylistUrlMatcher } from '../core/playlist/importer'
import { message, names, platforms, type Platform } from '../core/source-engine/types'
import { notify, official, profileId, savePlaylist, state } from '../store'
export function PlaylistImportModal({ close, go }: { close: () => void; go: (p: string) => void }) {
  const [input, set] = useState(''),
    [hint, choose] = useState<Platform>('netease')
  const [progress, report] = useState<number>(),
    [error, fail] = useState('')
  const controller = useRef<AbortController>(null)
  const query = useQueryClient()
  async function start() {
    const owner = profileId()
    const abort = new AbortController()
    const started = performance.now()
    let platform: Platform | undefined
    controller.current = abort
    fail('')
    report(0)
    try {
      const target = await PlaylistUrlMatcher.parse(
        input,
        hint,
        async (url) => (await http({ url })).url,
      )
      platform = target.platform
      abort.signal.throwIfAborted()
      if (target.code) throw new Error('请将酷狗码在酷狗中打开，复制公开歌单网址后导入')
      if (!native)
        throw new Error('请在原生客户端中导入 ' + names[target.platform] + ' 歌单 ' + target.playlistId)
      if (state().disabled.includes(target.platform))
        throw new Error('请先启用 ' + names[target.platform])
      const list = await importPlaylist(
        target,
        (t, n, size) =>
          query.fetchQuery({
            queryKey: ['playlist', t, n, size],
            queryFn: () => official.reader(t, n, size),
            staleTime: 30000,
            retry: false,
          }),
        (list) => savePlaylist(list, false, owner),
        report,
        abort.signal,
      )
      log('info', 'library', '歌单导入完成', {
        platform,
        count: list.tracks.length,
        elapsed: performance.now() - started,
      })
      go(list.id)
      close()
      notify(
        '已保存 ' +
          list.tracks.length +
          ' 首歌曲' +
          (target.platform === 'kugou' ? '，仅包含网页可见部分' : ''),
      )
    } catch (e) {
      if (!abort.signal.aborted) {
        log('error', 'library', '导入歌单失败', { platform, elapsed: performance.now() - started }, e)
        fail(message(e))
        report(undefined)
      }
    }
  }
  const cancel = () => {
    controller.current?.abort()
    close()
  }
  return (
    <Modal title="导入歌单" close={cancel}>
      <p className="hint">粘贴分享口令或歌单链接。使用纯数字 ID 时，请先选择平台。</p>
      <p className="hint import-account-hint">
        登录网易云音乐、QQ 音乐、酷狗音乐或酷我音乐账号后，打开「我的音乐」即可自动导入自己的歌单。
      </p>
      <textarea
        autoFocus
        placeholder="粘贴分享文本、链接或歌单 ID"
        value={input}
        onChange={(e) => set(e.target.value)}
        maxLength={6000}
      />
      <div className="tabs">
        {platforms.map((p) => (
          <button className={p === hint ? 'chosen' : ''} key={p} onClick={() => choose(p)}>
            {names[p]}
          </button>
        ))}
      </div>
      {error && <div className="feedback">{error}</div>}
      {progress !== undefined && (
        <div className="progress">
          <progress value={progress} max="100" />
          {progress}%
        </div>
      )}
      <div className="actions">
        <button className="sub" onClick={cancel}>
          取消
        </button>
        <button
          className="primary"
          onClick={() => void start()}
          disabled={!input.trim() || progress !== undefined}
        >
          <Import />
          开始导入
        </button>
      </div>
    </Modal>
  )
}
