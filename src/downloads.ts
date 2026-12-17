import { log } from './core/diagnostics'
import { create } from 'zustand'
import { download, type Progress, type DownloadRequest, type SavedFile } from './core/downloads'
import { message, type SongMeta, type Quality } from './core/source-engine/types'
import { saveAudio } from './adapters/downloads'
import { notify, sources } from './store'

export type Job = DownloadRequest & {
  status:
    'waiting' | 'resolving' | 'receiving' | 'checking' | 'cancelling' | 'cancelled' | 'done' | 'failed'
  source?: string
  progress?: Progress
  result?: SavedFile
  error?: string
}
export const pending = (job: Job) => !['cancelled', 'failed', 'done'].includes(job.status)
export const useJobs = create<{ items: Job[] }>(() => ({ items: [] }))
const jobs = () => useJobs.getState().items
const patch = (id: string, changes: Partial<Job>) =>
  useJobs.setState(({ items }) => ({
    items: items.map((item) => (item.id === id ? { ...item, ...changes } : item)),
  }))
let active: { id: string; controller: AbortController } | undefined

export function addDownload(song: SongMeta, quality: Quality) {
  const current = jobs().find(
    (j) =>
      pending(j) && j.song.platform === song.platform && j.song.id === song.id && j.quality === quality,
  )
  if (current) return current.id
  const id = crypto.randomUUID()
  useJobs.setState(({ items }) => ({ items: [...items, { id, song, quality, status: 'waiting' }] }))
  void runNext()
  return id
}
async function runNext() {
  if (active) return
  const job = jobs().find((j) => j.status === 'waiting')
  if (!job) return
  const { id, song } = job
  const controller = new AbortController()
  active = { id, controller }
  const started = performance.now()
  const context = { platform: song.platform, quality: job.quality }
  log('info', 'download', '开始下载', context)
  try {
    const result = await download(job, sources, saveAudio, controller.signal, (source, progress) => {
      patch(id, {
        source,
        progress,
        status: progress ? (progress.checking ? 'checking' : 'receiving') : 'resolving',
      })
    })
    log('info', 'download', '下载完成', { ...context, elapsed: performance.now() - started })
    patch(id, { status: 'done', ...result })
    notify(song.title + ' 已下载 · ' + result.result.format)
  } catch (e) {
    if (controller.signal.aborted) {
      log('info', 'download', '下载已取消', context)
      patch(id, { status: 'cancelled' })
    } else {
      log('error', 'download', '下载失败', { ...context, elapsed: performance.now() - started }, e)
      patch(id, { error: message(e), status: 'failed' })
      notify(song.title + ' 下载失败 · 请在下载管理中查看原因')
    }
  } finally {
    active = undefined
    void runNext()
  }
}
export function cancelDownload(id: string) {
  if (active?.id === id) {
    patch(id, { status: 'cancelling' })
    active.controller.abort()
  } else if (jobs().some((j) => j.id === id && j.status === 'waiting'))
    patch(id, { status: 'cancelled' })
}
export function clearJobs() {
  useJobs.setState(({ items }) => ({ items: items.filter(pending) }))
}
