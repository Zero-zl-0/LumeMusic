import { names, type Quality, type Track } from './source-engine/types'

export const areas = {
  app: '应用',
  playback: '播放',
  source: '音源',
  network: '网络',
  library: '资料库',
  account: '账号',
  download: '下载',
  update: '更新',
} as const
export const levels = { error: '错误', warn: '警告', info: '信息', debug: '调试' } as const
export type LogArea = keyof typeof areas
export type LogLevel = keyof typeof levels
export interface LogEntry {
  time: number
  level: LogLevel
  area: LogArea
  message: string
  detail: string
}
export interface LogSnapshot {
  entries: LogEntry[]
  revision: number
  temporary: boolean
  skipped: number
}
const platforms = { ...names, local: '本地音乐', studio: '内置曲目' }
const formats = { '128k': '128K', '320k': '320K', flac: 'FLAC', hires: 'Hi-Res' }
export interface LogFields {
  platform?: Track['platform']
  source?: '官方' | 'LX' | '自定义' | `内置 LX #${number}`
  quality?: Quality
  requested?: Quality
  elapsed?: number
  count?: number
  failed?: number
  status?: number
  attempt?: number
  line?: number
  column?: number
}

// The error string may contain a signed URL, a plugin response or a local path.
// Match known symptoms and never serialize the original message, stack or object.
export function errorKind(error: unknown) {
  let reason = ''
  try {
    if (typeof error === 'string') reason = error
    else if (error instanceof Error) reason = error.name + ' ' + error.message
    else if (error instanceof DOMException) reason = error.name
  } catch {
    return '异常信息不可读'
  }
  reason = reason.slice(0, 2048)
  const code = /HTTP\s*([45]\d\d)\b/i.exec(reason)
  if (code) return 'HTTP ' + code[1]
  if (reason.includes('音频响应头超时')) return '音频服务器响应超时'
  if (reason.includes('音频数据等待超时')) return '音频传输停滞'
  if (reason.includes('原生音频响应超时')) return '原生播放器响应超时'
  if (reason.includes('音频焦点')) return '未取得音频焦点'
  if (/播放服务|ForegroundService/.test(reason)) return '后台播放服务不可用'
  if (reason.includes('音频服务已重置')) return '系统音频服务已重置'
  if (reason.includes('预载音频已释放')) return '预载音频已释放'
  if (/原生音频(启动|恢复)失败/.test(reason)) return '原生播放器启动失败'
  if (reason.includes('音频播放进度未推进')) return '音频播放进度未推进'
  if (reason.includes('播放被中断')) return '播放被中断'
  if (reason.includes('仅允许标准 HTTPS')) return '媒体或请求地址不符合 HTTPS 策略'
  if (reason.includes('仅允许公网域名')) return '请求地址缺少有效公网域名'
  if (/超时|timeout|timed out/i.test(reason)) return '请求超时'
  if (/取消|AbortError|已停止播放/i.test(reason)) return '已取消'
  if (/试听|片段/i.test(reason)) return '仅有试听片段'
  if (/没有启用|请先启用|请先在音源/.test(reason)) return '未启用可用音源'
  if (/解码|Decode|NotSupportedError|音频格式|不受支持/i.test(reason)) return '解码或格式不受支持'
  if (/音频时长|时长不符|完整歌曲/.test(reason)) return '时长不匹配'
  if (/分段|传输中断|下载中断/.test(reason)) return '媒体传输中断'
  if (/音频响应|未返回可用地址|未提供可用|未找到可用|无法解析播放/.test(reason)) return '无可用媒体'
  if (/凭据|未登录|授权|鉴权|登录已失效/.test(reason)) return '账号或授权不可用'
  if (/DNS|域名解析/i.test(reason)) return '域名解析失败'
  if (/证书|TLS|SSL/i.test(reason)) return '安全连接失败'
  if (/HTTPS|保留地址|不允许的请求|已阻止/.test(reason)) return '请求被安全策略拦截'
  if (/network|fetch|连接|网络|断网|offline|connect/i.test(reason)) return '网络连接失败'
  if (/QuotaExceeded|空间不足|disk full|no space/i.test(reason)) return '存储空间不足'
  if (/权限|拒绝访问|permission|NotAllowedError|access denied/i.test(reason)) return '没有操作权限'
  if (/校验|摘要|checksum/i.test(reason)) return '文件校验失败'
  if (/丢失|不存在|not found/i.test(reason)) return '资源不存在'
  if (/过大|超出限制|大小限制/.test(reason)) return '超出大小限制'
  if (/数据库|sqlite|indexeddb/i.test(reason)) return '数据库异常'
  if (/脚本|QuickJS|Worker|沙盒/i.test(reason)) return '音源脚本异常'
  if (/JSON|SyntaxError|ZodError|解析失败|无法解析/i.test(reason)) return '数据格式异常'
  if (/TypeError/i.test(reason)) return '类型错误'
  if (/RangeError/i.test(reason)) return '范围错误'
  if (/ReferenceError/i.test(reason)) return '引用错误'
  return '未分类异常'
}

let sink: ((entry: LogEntry) => void) | undefined
export function setLogSink(next?: typeof sink) {
  sink = next
}

export function log(
  level: LogLevel,
  area: LogArea,
  message: string,
  fields: LogFields = {},
  error?: unknown,
) {
  if (!sink) return
  const { platform, source, quality, requested, count, failed, elapsed, status, attempt, line, column } =
    fields
  const detail = [
    attempt !== undefined && '播放 #' + attempt,
    platform && platforms[platform],
    source,
    requested && '首选 ' + formats[requested],
    quality && formats[quality],
    status && 'HTTP ' + status,
    count !== undefined && '共 ' + count + ' 项',
    failed !== undefined && '失败 ' + failed + ' 项',
    elapsed !== undefined && Math.max(0, Math.round(elapsed)) + ' ms',
    line && '行 ' + line,
    column && '列 ' + column,
    error !== undefined && errorKind(error),
  ]
    .filter(Boolean)
    .join(' · ')
  sink({ time: Date.now(), level, area, message, detail })
}

export function matchLog(entry: LogEntry, level: string, area: string, keyword: string) {
  if ((level && entry.level !== level) || (area && entry.area !== area)) return false
  const query = keyword.trim().toLowerCase()
  return (
    !query ||
    [entry.message, entry.detail, areas[entry.area], levels[entry.level], entry.level, entry.area].some(
      (value) => value.toLowerCase().includes(query),
    )
  )
}

export function formatLogs(rows: LogEntry[], version: string, platform: string, exported: Date) {
  const lines = [
    'LumeMusic ' + version + ' · 运行日志 · ' + platform,
    '导出时间 ' + exported.toISOString() + ' · ' + rows.length + ' 条 · UTC',
    '',
    ...rows.map((row) =>
      [
        new Date(row.time).toISOString(),
        '[' + row.level.toUpperCase() + ']',
        '[' + areas[row.area] + ']',
        row.message,
        row.detail,
      ]
        .filter(Boolean)
        .join(' '),
    ),
  ]
  return lines.join('\r\n')
}
