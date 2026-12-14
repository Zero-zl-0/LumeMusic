import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Download, FolderOpen, RotateCw, X, ChevronRight } from 'lucide-react'
import { directory } from '../adapters/downloads'
import { names, type SongMeta, type Quality } from '../core/source-engine/types'
import { downloadLevels } from '../core/downloads'
import { addDownload, cancelDownload, clearJobs, pending, useJobs, type Job } from '../downloads'
import { usePlayer } from '../store'
import { Art, Icon, Modal, time } from './common'

const levels: { level: Quality; name: string; info: string }[] = [
  { level: '128k', name: '标准', info: '128 kbps' },
  { level: '320k', name: '高品质', info: '320 kbps' },
  { level: 'flac', name: '无损', info: 'FLAC' },
  { level: 'hires', name: 'Hi-Res', info: '24 bit FLAC' },
]
const statuses: Record<Job['status'], string> = {
  waiting: '排队中',
  resolving: '正在解析',
  receiving: '下载中',
  checking: '正在校验音频',
  cancelling: '正在取消',
  cancelled: '已取消',
  failed: '下载失败',
  done: '已保存',
}
const size = (n: number) => (n / 1048576).toFixed(1) + ' MB'
function Folder() {
  const [error, setError] = useState(false)
  const path = useQuery({
    queryKey: ['download-directory'],
    queryFn: () => directory(),
    staleTime: Infinity,
    retry: false,
  })
  return (
    <button
      type="button"
      className="download-folder"
      title={path.data ?? '打开下载目录'}
      onClick={() =>
        void directory(true)
          .then(() => setError(false))
          .catch(() => setError(true))
      }
    >
      <FolderOpen />
      <span className="truncate">
        {error ? '打开目录失败，请重试' : (path.data ?? '系统下载目录 / LumeMusic')}
      </span>
      <ChevronRight />
    </button>
  )
}
function Summary({ song }: { song: SongMeta }) {
  return (
    <div className="download-song">
      <Art url={song.cover} track={song} />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <strong className="truncate">{song.title}</strong>
          {song.vip && <span className="vip">VIP</span>}
        </div>
        <p className="truncate">
          {song.artist} · {names[song.platform]}
          {song.duration > 0 && ' · ' + time(song.duration)}
        </p>
      </div>
    </div>
  )
}
function Status({ job }: { job: Job }) {
  const { status, progress, result } = job
  const percent = progress?.total
    ? Math.min(100, Math.floor((progress.received * 100) / progress.total))
    : undefined
  return (
    <div className={'download-status ' + status} aria-live="polite">
      <div className="flex items-center gap-2">
        <strong>{statuses[status]}</strong>
        <span className="truncate">
          {result?.format ?? levels.find((l) => l.level === job.quality)?.info}
          {job.source && ' · ' + job.source}
        </span>
        {result ? (
          <span className="ml-auto shrink-0">
            {size(result.bytes)} · {time(result.duration)}
          </span>
        ) : status === 'receiving' && progress ? (
          <span className="ml-auto shrink-0">
            {size(progress.received)}
            {percent !== undefined && ' · ' + percent + '%'}
          </span>
        ) : null}
      </div>
      {pending(job) && (
        <progress max={100} value={status === 'receiving' ? percent : undefined} aria-label="下载进度" />
      )}
      {job.error && <p>{job.error}</p>}
      {result && (
        <p className="truncate" title={result.filename}>
          {result.filename}
        </p>
      )}
    </div>
  )
}

export function DownloadSheet({
  song,
  close,
  initial,
}: {
  song: SongMeta
  close: () => void
  initial?: Quality
}) {
  const plugins = usePlayer((s) => s.plugins),
    disabled = usePlayer((s) => s.disabled)
  const options = downloadLevels(
    song.platform,
    plugins.filter((p) => !disabled.includes(p.meta.id)).map((p) => p.meta),
  )
  const [choice, select] = useState<Quality>(initial ?? '320k')
  const quality = options.includes(choice) ? choice : options[0]
  const [id, show] = useState<string>()
  const job = useJobs((s) => s.items.find((j) => j.id === id))
  return (
    <Modal title={job ? '下载歌曲' : '选择下载音质'} close={close}>
      <Summary song={song} />
      {!job && (
        <>
          {options.length ? (
            <div className="download-levels" role="group" aria-label="下载音质">
              {levels.map(({ level, name, info }) => {
                const available = options.includes(level)
                const bytes = song.details?.sizes?.[level]
                return (
                  <button
                    key={level}
                    data-quality={level}
                    disabled={!available}
                    aria-pressed={level === quality}
                    onClick={() => select(level)}
                  >
                    <span className="level-indicator">{quality === level && <Check />}</span>
                    <strong>{name}</strong>
                    <span>{info}</span>
                    <small>{available ? (bytes ? '约 ' + bytes : '大小未知') : '音源不支持'}</small>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="hint">请先在「音源管理」中导入并启用支持{names[song.platform]}的洛雪音源。</p>
          )}
          {options.length > 0 && (
            <p className="download-note">
              通过洛雪音源下载，请确认你有权保存此曲。遇到试听片段或音质不符时不会保存。
            </p>
          )}
        </>
      )}
      {job && <Status job={job} />}
      <Folder />
      <div className="actions">
        {!job ? (
          <>
            <button className="sub" onClick={close}>
              取消
            </button>
            <button
              className="primary"
              disabled={!quality}
              onClick={() => quality && show(addDownload(song, quality))}
            >
              <Download />
              开始下载
            </button>
          </>
        ) : pending(job) ? (
          <>
            <button
              className="sub"
              disabled={job.status === 'cancelling'}
              onClick={() => cancelDownload(job.id)}
            >
              取消下载
            </button>
            <button className="primary" onClick={close}>
              在后台下载
            </button>
          </>
        ) : job.result ? (
          <button className="primary" onClick={close}>
            <Check />
            完成
          </button>
        ) : (
          <>
            <button className="sub" onClick={() => show(undefined)}>
              重新选择音质
            </button>
            <button className="primary" onClick={() => show(addDownload(song, job.quality))}>
              <RotateCw />
              重试
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

export function Downloads() {
  const items = useJobs((s) => s.items),
    count = items.filter(pending).length
  const [selected, set] = useState<Job>()
  return (
    <section className="downloads">
      <div className="flex items-center justify-between gap-4">
        <h1>下载管理</h1>
        <button className="sub" disabled={items.length === count} onClick={clearJobs}>
          清除已结束记录
        </button>
      </div>
      <p className="hint">
        {count > 0 ? count + ' 首等待或正在下载 · ' : ''}仅显示本次运行的记录，清除记录会保留本地文件。
      </p>
      <Folder />
      {!items.length ? (
        <div className="empty">
          <Download />
          点击在线歌曲旁的下载按钮，选择音质
        </div>
      ) : (
        <div className="download-items">
          {items.map((job) => (
            <article className="download-item" key={job.id}>
              <Summary song={job.song} />
              <Status job={job} />
              <div className="flex items-center">
                {pending(job) ? (
                  <Icon
                    title="取消下载"
                    disabled={job.status === 'cancelling'}
                    onClick={() => cancelDownload(job.id)}
                  >
                    <X />
                  </Icon>
                ) : (
                  <>
                    {!job.result && (
                      <Icon title="重试" onClick={() => addDownload(job.song, job.quality)}>
                        <RotateCw />
                      </Icon>
                    )}
                    <Icon title="重新选择音质" onClick={() => set(job)}>
                      <Download />
                    </Icon>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {selected && (
        <DownloadSheet song={selected.song} initial={selected.quality} close={() => set(undefined)} />
      )}
    </section>
  )
}
