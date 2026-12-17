import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ChevronDown, Download, RefreshCw, Search, Trash2 } from 'lucide-react'
import { logs } from '../adapters/diagnostics'
import { ios, mobile, native } from '../adapters/platform'
import { saveTextFile } from '../adapters/sites'
import { areas, levels, matchLog, formatLogs, type LogSnapshot } from '../core/diagnostics'
import { Icon } from './common'

const pageSize = 50
const platform = ios ? 'iOS' : mobile ? 'Android' : native ? 'Windows' : '浏览器预览'
const clock = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export function LogViewer() {
  const [data, setData] = useState<LogSnapshot>()
  const [level, setLevel] = useState('')
  const [area, setArea] = useState('')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const [confirm, setConfirm] = useState(false)
  const [action, setAction] = useState<'export' | 'clear'>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [readFailed, setReadFailed] = useState(false)
  const revision = useRef<number>(undefined)
  const generation = useRef(0)
  const list = useRef<HTMLDivElement>(null)
  const refresh = useCallback(async (force = false) => {
    const id = ++generation.current
    try {
      const snapshot = await logs().read(force ? undefined : revision.current)
      if (id !== generation.current) return
      if (snapshot) {
        revision.current = snapshot.revision
        setData(snapshot)
      }
      setReadFailed(false)
    } catch {
      if (id === generation.current) setReadFailed(true)
    }
  }, [])

  useEffect(() => {
    if (action || confirm) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (first = false) => {
      if (first || (!document.hidden && !list.current?.scrollTop)) await refresh()
      if (active) timer = setTimeout(() => void poll(), 3000)
    }
    void poll(true)
    return () => {
      active = false
      generation.current++
      clearTimeout(timer)
    }
  }, [action, confirm, refresh])

  const rows = useMemo(
    () => (data?.entries ?? []).filter((entry) => matchLog(entry, level, area, query)).reverse(),
    [data, level, area, query],
  )
  const total = data?.entries.length ?? 0
  const resetPage = () => {
    setLimit(pageSize)
    if (list.current) list.current.scrollTop = 0
  }

  async function run(mode: 'export' | 'clear') {
    if (action) return
    setAction(mode)
    setNotice('')
    setError('')
    try {
      if (mode === 'clear') {
        await logs().clear()
        revision.current = undefined
        setData(undefined)
        setQuery('')
        setLevel('')
        setArea('')
        resetPage()
        setNotice('已清空本机运行日志')
      } else {
        // Export a fresh, complete snapshot, independent of filters and pagination.
        const snapshot = await logs().read()
        if (!snapshot?.entries.length) throw new Error('暂无可导出的日志')
        const date = new Date()
        const name = 'Logs-' + date.toISOString().replace(/[^0-9]/g, '')
        const text = formatLogs(snapshot.entries, __APP_VERSION__, platform, date)
        const result = await saveTextFile(name, text)
        setNotice('已导出 ' + snapshot.entries.length + ' 条日志 · ' + result)
      }
    } catch {
      setError(
        mode === 'clear'
          ? '清空失败，请检查存储权限并重试。'
          : '导出失败，请检查存储权限和剩余空间后重试。',
      )
    } finally {
      setConfirm(false)
      setAction(undefined)
    }
  }
  return (
    <section className="log-view" aria-label="运行日志">
      <div className="log-controls">
        <strong>
          {data
            ? rows.length === total
              ? total + ' 条记录'
              : rows.length + ' / ' + total + ' 条'
            : '运行日志'}
        </strong>
        <button
          className="sub"
          disabled={!!action || confirm || !total}
          onClick={() => void run('export')}
          title="导出全部日志"
        >
          <Download />
          {action === 'export' ? '导出中' : '导出全部'}
        </button>
        <button
          className="sub log-danger"
          disabled={!!action || confirm || (!total && !data?.skipped)}
          onClick={() => {
            setError('')
            setNotice('')
            setConfirm(true)
          }}
        >
          <Trash2 />
          清空日志
        </button>
      </div>
      {confirm && (
        <div className="log-confirm" role="alert">
          <p>确定清空本机全部运行日志？清空后无法恢复，已导出的文件、歌单和播放历史会保留。</p>
          <div>
            <button className="sub" disabled={!!action} onClick={() => setConfirm(false)}>
              取消
            </button>
            <button className="sub log-danger" disabled={!!action} onClick={() => void run('clear')}>
              {action === 'clear' ? '清空中' : '确认清空'}
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p className="log-result" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="log-danger" role="alert">
          {error}
        </p>
      )}
      {readFailed && (
        <p className="log-danger" role="alert">
          读取日志失败，请刷新重试。
        </p>
      )}
      {data?.temporary && (
        <p className="log-danger" role="status">
          存储不可用，部分记录仅在本次运行中保留，请及时导出。
        </p>
      )}
      {!!data?.skipped && (
        <p className="log-danger" role="status">
          部分记录无法读取，查看和导出时已跳过。
        </p>
      )}
      <div className="log-search">
        <label>
          <Search />
          <input
            type="search"
            value={query}
            aria-label="搜索日志"
            placeholder="搜索日志"
            maxLength={120}
            onChange={(event) => {
              setQuery(event.target.value)
              resetPage()
            }}
          />
        </label>
        <select
          value={area}
          aria-label="日志模块"
          onChange={(event) => {
            setArea(event.target.value)
            resetPage()
          }}
        >
          <option value="">全部模块</option>
          {Object.entries(areas).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <Icon
          title="刷新日志"
          disabled={!!action || confirm}
          onClick={() => {
            resetPage()
            void refresh(true)
          }}
        >
          <RefreshCw />
        </Icon>
      </div>
      <div className="log-levels" role="group" aria-label="日志级别">
        {Object.entries({ '': '全部', ...levels }).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={level === key}
            onClick={() => {
              setLevel(key)
              resetPage()
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="log-entries" ref={list} tabIndex={0} aria-label="日志记录">
        {rows.slice(0, limit).map((row, index) => (
          <article key={row.time + '-' + index}>
            <div className="log-meta">
              <strong data-level={row.level}>{levels[row.level]}</strong>
              <span>{areas[row.area]}</span>
              <time dateTime={new Date(row.time).toISOString()}>
                {clock.format(row.time)}.{String(row.time % 1000).padStart(3, '0')}
              </time>
            </div>
            <p>{row.message}</p>
            {row.detail && <small>{row.detail}</small>}
          </article>
        ))}
        {!rows.length && (
          <div className="log-empty">
            <Activity />
            {readFailed
              ? '日志暂不可用'
              : !data
                ? '正在读取日志…'
                : total
                  ? '没有符合条件的日志'
                  : '暂无运行日志'}
          </div>
        )}
        {rows.length > limit && (
          <button className="log-more" onClick={() => setLimit((n) => n + pageSize)}>
            加载更多
            <ChevronDown />
          </button>
        )}
      </div>
      <p className="log-note">日志仅保存在本机，按容量自动轮换。导出包含所有级别和模块的记录。</p>
    </section>
  )
}
