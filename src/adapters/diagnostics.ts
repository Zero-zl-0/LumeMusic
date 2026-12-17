import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'
import { areas, levels, log, setLogSink, type LogEntry, type LogSnapshot } from '../core/diagnostics'

export interface LogStorage {
  append(entries: LogEntry[]): Promise<void>
  read(revision?: number): Promise<LogSnapshot | null>
  clear(): Promise<void>
}

const nativeStorage: LogStorage = {
  append: (entries) => invoke('append_logs', { entries }),
  read: (revision) => invoke('read_logs', { revision }),
  clear: () => invoke('clear_logs'),
}

const previewKey = 'lumemusic-preview-logs'
const row = z.object({
  time: z.number().int().min(0).max(8640000000000000),
  level: z.enum(Object.keys(levels) as [keyof typeof levels, ...(keyof typeof levels)[]]),
  area: z.enum(Object.keys(areas) as [keyof typeof areas, ...(keyof typeof areas)[]]),
  message: z.string().max(240),
  detail: z.string().max(768),
})

// The development browser has no Rust process. Keep its journal separate
// from SQLite and the user's library, with the same read/clear semantics.
function previewStorage(): LogStorage {
  let entries: LogEntry[] = []
  let revision = 1
  let temporary = false
  let skipped = 0
  try {
    const data: unknown = JSON.parse(localStorage.getItem(previewKey) ?? '[]')
    if (Array.isArray(data)) {
      for (const item of data.slice(-500)) {
        const result = row.safeParse(item)
        if (result.success) entries.push(result.data)
        else skipped++
      }
    }
  } catch {
    skipped++
  }
  return {
    async append(batch) {
      entries = entries.concat(batch).slice(-500)
      revision++
      try {
        localStorage.setItem(previewKey, JSON.stringify(entries))
        temporary = false
      } catch {
        temporary = true
      }
    },
    async read(previous) {
      return previous === revision ? null : { entries, revision, temporary, skipped }
    },
    async clear() {
      localStorage.removeItem(previewKey)
      entries = []
      revision++
      skipped = 0
      temporary = false
    },
  }
}

export class LogClient {
  private pending: LogEntry[] = []
  private unsaved: LogEntry[] = []
  private timer?: ReturnType<typeof setTimeout>
  private tail = Promise.resolve()
  constructor(private storage: LogStorage) {}

  // Order writes, snapshots and deletion even when IPC responses take different
  // amounts of time. A rejected operation must not poison the next operation.
  private enqueue<T>(operation: () => Promise<T>) {
    const next = this.tail.then(operation)
    this.tail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }
  append(entry: LogEntry) {
    this.pending.push(entry)
    if (entry.level === 'error' || this.pending.length >= 48) this.flush()
    else this.timer ??= setTimeout(() => this.flush(), 250)
  }
  flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.pending.length) return
    const batch = this.pending
    this.pending = []
    void this.enqueue(async () => {
      try {
        await this.storage.append(batch)
      } catch {
        // Never report a logging failure back through the same logger.
        this.unsaved = this.unsaved.concat(batch).slice(-500)
      }
    })
  }
  read(revision?: number) {
    this.flush()
    return this.enqueue(async () => {
      const snapshot = await this.storage.read(this.unsaved.length ? undefined : revision)
      if (!snapshot || !this.unsaved.length) return snapshot
      return {
        ...snapshot,
        temporary: true,
        entries: snapshot.entries.concat(this.unsaved).sort((a, b) => a.time - b.time),
      }
    })
  }
  clear() {
    this.flush()
    return this.enqueue(async () => {
      await this.storage.clear()
      this.unsaved = []
    })
  }
}

let client: LogClient | undefined
export function logs() {
  if (!client) throw new Error('日志服务尚未启动')
  return client
}

export function startLogging(native: boolean) {
  if (client) return
  const journal = new LogClient(native ? nativeStorage : previewStorage())
  client = journal
  setLogSink((entry) => journal.append(entry))
  window.addEventListener('error', (event) => {
    log(
      'error',
      'app',
      '界面发生未捕获异常',
      { line: event.lineno, column: event.colno },
      event.error ?? event.message,
    )
  })
  window.addEventListener('unhandledrejection', (event) => {
    log('error', 'app', '异步任务未处理异常', {}, event.reason)
  })
  window.addEventListener('pagehide', () => journal.flush())
  document.addEventListener('visibilitychange', () => {
    log('debug', 'app', document.hidden ? '进入后台' : '返回前台')
    if (document.hidden) journal.flush()
  })
  log('info', 'app', '播放器启动 · v' + __APP_VERSION__)
  journal.flush()
}
