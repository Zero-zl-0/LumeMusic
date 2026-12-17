import { afterEach, describe, expect, it, vi } from 'vitest'
import { LogClient, type LogStorage } from '../src/adapters/diagnostics'
import { errorKind, log, setLogSink, matchLog, formatLogs, type LogEntry } from '../src/core/diagnostics'

const entry = (time: number): LogEntry => ({
  time,
  level: 'info',
  area: 'playback',
  message: '开始播放',
  detail: '320K',
})
function memory(): LogStorage {
  let records: LogEntry[] = []
  let revision = 0
  return {
    async append(batch) {
      records.push(...batch)
      revision++
    },
    async read(prev) {
      return prev === revision ? null : { revision, entries: [...records], temporary: false, skipped: 0 }
    },
    async clear() {
      records = []
      revision++
    },
  }
}

describe('运行日志', () => {
  afterEach(() => {
    setLogSink()
    vi.useRealTimers()
  })
  it('只保留故障分类，不保存异常中的凭据、链接、文件名和任意对象', () => {
    const entries: LogEntry[] = []
    setLogSink((item) => entries.push(item))
    log(
      'warn',
      'network',
      '代理请求失败',
      { platform: 'qq', elapsed: 99.7 },
      new Error('HTTP 403 https://a.test/secret?token=xxx Cookie: USER=Alice'),
    )
    log('error', 'library', '写入失败', {}, 'C:\\Users\\Alice\\secret.mp3 权限不足')
    log('error', 'app', '异步异常', {}, { token: 'secret', nickname: 'Alice' })
    const saved = JSON.stringify(entries)
    expect(saved).not.toMatch(/Alice|secret|token|a\.test|Cookie|xxx/)
    expect(entries[0].detail).toContain('HTTP 403')
    expect(entries[0].detail).toContain('100 ms')
    expect(entries[1].detail).toContain('没有操作权限')
    expect(errorKind('timeout')).toBe('请求超时')
    expect(errorKind('只返回试听')).toBe('仅有试听片段')
  })
  it('筛选互相叠加，导出保留所有记录、毫秒时间与版本号', () => {
    const rows = [
      entry(1000),
      { ...entry(1100), area: 'app' as const, level: 'error' as const, message: '加载失败' },
    ]
    expect(rows.filter((r) => matchLog(r, 'info', 'playback', ' 320k '))).toEqual([rows[0]])
    expect(rows.filter((r) => matchLog(r, '', 'app', '错误'))).toEqual([rows[1]])
    expect(rows.filter((r) => matchLog(r, 'warn', 'app', ''))).toHaveLength(0)
    const content = formatLogs(rows, '1.2.3', 'iOS', new Date(2000))
    expect(content).toContain('1.2.3 · 运行日志 · iOS')
    expect(content).toContain('1970-01-01T00:00:01.100Z [ERROR] [应用] 加载失败')
    expect(content).toContain('[INFO] [播放] 开始播放 320K')
  })
  it('自动批量写入，错误立即提交，快照在无变化时不重复读取', async () => {
    vi.useFakeTimers()
    const backend = memory()
    const save = vi.spyOn(backend, 'append')
    const client = new LogClient(backend)
    client.append(entry(1))
    client.append(entry(2))
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(save).toHaveBeenCalledTimes(1)
    client.append({ ...entry(3), level: 'error' })
    await Promise.resolve()
    expect(save).toHaveBeenCalledTimes(2)
    const result = await client.read()
    expect(result?.entries).toHaveLength(3)
    expect(await client.read(result?.revision)).toBeNull()
  })
  it('清空会等待进行中的写入，只保留确认后新增的记录', async () => {
    const backend = memory()
    const append = backend.append
    let finish = () => {}
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    backend.append = async (batch) => {
      await gate
      await append(batch)
    }
    const client = new LogClient(backend)
    client.append(entry(1))
    client.flush()
    client.append(entry(2))
    const clearing = client.clear()
    client.append(entry(3))
    const afterwards = client.read()
    finish()
    await clearing
    expect((await afterwards)?.entries).toEqual([entry(3)])
  })
  it('写入异常时保留内存记录，清空失败可以重试', async () => {
    const backend = memory()
    vi.spyOn(backend, 'append').mockRejectedValueOnce(Error('storage'))
    vi.spyOn(backend, 'clear').mockRejectedValueOnce(Error('denied'))
    const client = new LogClient(backend)
    client.append(entry(1))
    expect(await client.read()).toMatchObject({ temporary: true, entries: [entry(1)] })
    await expect(client.clear()).rejects.toThrow('denied')
    client.append(entry(2))
    expect((await client.read())?.entries).toEqual([entry(1), entry(2)])
    await client.clear()
    expect(await client.read()).toMatchObject({ temporary: false, entries: [] })
  })
})
