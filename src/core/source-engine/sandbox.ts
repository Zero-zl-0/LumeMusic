import { z } from 'zod'
import { musicInfo, lxQuality, usesLX } from './lx'
import { lxMetaSchema } from './types'
import {
  https,
  requestSchema,
  metaSchema,
  songSchema,
  streamSchema,
  lyricSchema,
  message,
  retry,
  type Http,
  type PluginRecord,
  type ISourcePlugin,
} from './types'
const maxScript = 524288
type Method = 'meta' | Exclude<keyof ISourcePlugin, 'meta'>
const terms = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('request'), id: z.number().int(), value: z.unknown() }),
  z.object({ kind: z.literal('done'), value: z.unknown() }),
  z.object({ kind: z.literal('error'), value: z.string() }),
])
export class Sandbox {
  constructor(private http: Http) {}
  private execute(
    code: string,
    method: Method,
    args: unknown[] = [],
    signal?: AbortSignal,
  ): Promise<unknown> {
    signal?.throwIfAborted()
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./sandbox.worker.ts', import.meta.url), { type: 'module' })
      const network = new AbortController()
      let requests = 0,
        closed = false
      const timeout = setTimeout(
        () =>
          finish(
            method === 'meta' && usesLX(code)
              ? 'LX 初始化超时，请检查 inited 事件和脚本协议'
              : '音源执行超时',
          ),
        method === 'meta' ? 5000 : 15000,
      )
      const onAbort = () => finish('已取消音源请求')
      signal?.addEventListener('abort', onAbort, { once: true })
      function finish(error?: string, value?: unknown) {
        if (closed) return
        closed = true
        signal?.removeEventListener('abort', onAbort)
        clearTimeout(timeout)
        network.abort()
        worker.terminate()
        if (error !== undefined) reject(new Error(error || '音源执行失败'))
        else resolve(value)
      }
      worker.onerror = (e) => finish(e.message)
      worker.onmessage = async (event: MessageEvent<unknown>) => {
        if (closed) return
        const parsed = terms.safeParse(event.data)
        if (!parsed.success) return finish('音源消息无效')
        const data = parsed.data
        if (data.kind === 'error') return finish(data.value.slice(0, 300))
        if (data.kind === 'done') return finish(undefined, data.value)
        // Some LX resolvers race several servers. Reject excess requests
        // individually so the first eight can still return a playable URL.
        if (++requests > 8) {
          if (method !== 'getMusicUrl' || requests > 32) return finish('脚本请求过多')
          worker.postMessage({ id: data.id, error: '本次播放地址解析的请求次数已达上限' })
          return
        }
        if (method === 'meta') {
          worker.postMessage({ id: data.id, error: '初始化阶段禁止联网' })
          return
        }
        try {
          const request = requestSchema.safeParse(data.value)
          if (!request.success) throw new Error('此接口请求不受支持，请使用标准 HTTPS 地址')
          const result = await this.http(
            {
              ...request.data,
              maxBytes: 1048576,
              timeoutMs: Math.min(10000, request.data.timeoutMs ?? 8000),
            },
            network.signal,
          )
          if (!closed) worker.postMessage({ id: data.id, value: result })
        } catch (e) {
          if (!closed) worker.postMessage({ id: data.id, error: message(e) })
        }
      }
      worker.postMessage({ code, method, args })
    })
  }
  async inspect(code: string, subscription?: string): Promise<PluginRecord> {
    const bytes = new TextEncoder().encode(code)
    if (!code.trim() || bytes.length > maxScript) throw new Error('脚本须在 1 B 至 512 KiB 之间')
    const schema = usesLX(code) ? lxMetaSchema : metaSchema
    const meta = schema.parse(await this.execute(code, 'meta'))
    if (['netease', 'qq', 'kugou', 'kuwo', 'studio', 'local'].includes(meta.id))
      throw new Error('音源 ID 已保留')
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('')
    return { code, meta, hash, subscription }
  }
  async local(file: File) {
    if (!/\.js$/i.test(file.name) || file.size > maxScript)
      throw new Error('请选择不超过 512 KiB 的 .js 文件')
    return this.inspect(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  }
  async download(input: string) {
    const url = https.parse(input.trim())
    const res = await retry(() => this.http({ url, maxBytes: maxScript }), 2)
    if (res.status !== 200 || /^\s*</.test(res.body)) throw new Error('下载失败，请使用脚本原始链接')
    return this.inspect(res.body, url)
  }
  bind({ code, meta }: PluginRecord): ISourcePlugin {
    const play = (args: unknown[], signal?: AbortSignal) =>
      this.execute(code, 'getMusicUrl', args, signal)
    const call = (method: Method, ...args: unknown[]) => this.execute(code, method, args)
    return {
      meta,
      async search(keyword, platform, page, limit) {
        if (meta.protocol === 'lx') return []
        const tracks = z
          .array(songSchema)
          .max(200)
          .parse(await call('search', keyword, platform, page, limit))
        return tracks.filter((t) => t.platform === platform).map((t) => ({ ...t, sourceId: meta.id }))
      },
      async getMusicUrl(song, q, signal) {
        const result =
          meta.protocol === 'lx'
            ? await play([musicInfo(song), lxQuality(q)], signal)
            : await play([song, q], signal)
        return streamSchema.parse(typeof result === 'string' ? { url: result, quality: q } : result)
      },
      async getLyric(song) {
        const value = await call('getLyric', song)
        return lyricSchema.parse(typeof value === 'string' ? { original: value } : value)
      },
      async getPic(song) {
        return https.parse(await call('getPic', song))
      },
    }
  }
}
