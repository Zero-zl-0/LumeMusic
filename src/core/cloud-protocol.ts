import { z } from 'zod'
import { validateCollection, type Collection } from './cloud-library'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
function base64(bytes: Uint8Array) {
  let value = ''
  for (let i = 0; i < bytes.length; i += 16384)
    value += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(value)
}
export async function credentials(server: string, name: string, password: string) {
  if (!crypto.subtle) throw Error('当前系统不支持安全加密')
  if (!/^[a-z0-9_]{3,32}$/.test(name)) throw Error('用户名需为 3–32 位字母、数字或下划线')
  if (password.length < 12 || password.length > 128) throw Error('密码需为 12–128 个字符')
  const input = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const salt = encoder.encode('LumeMusic/v1/' + server + '/' + name)
  const root = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, hash: 'SHA-256', iterations: 600000 },
    input,
    256,
  )
  const seed = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits', 'deriveKey'])
  const params = (purpose: string) => ({
    name: 'HKDF',
    salt,
    hash: 'SHA-256',
    info: encoder.encode(purpose),
  })
  const auth = await crypto.subtle.deriveBits(params('login'), seed, 256)
  const proof = Array.from(new Uint8Array(auth), (b) => b.toString(16).padStart(2, '0')).join('')
  const key = await crypto.subtle.deriveKey(
    params('library'),
    seed,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  return { proof, key }
}
export async function seal(key: CryptoKey, context: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(JSON.stringify(value)),
  )
  const result = new Uint8Array(12 + bytes.byteLength)
  result.set(iv)
  result.set(new Uint8Array(bytes), 12)
  return base64(result)
}
export async function unseal(key: CryptoKey, context: string, vault: string): Promise<unknown> {
  try {
    const bytes = Uint8Array.from(atob(vault), (v) => v.charCodeAt(0))
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(context) },
      key,
      bytes.slice(12),
    )
    return JSON.parse(decoder.decode(clear))
  } catch {
    throw Error('资料库解密失败，已停止同步')
  }
}

export type Request = (
  server: string,
  action: string,
  body: unknown,
  token?: string,
) => Promise<[number, string]>
export class ApiError extends Error {
  constructor(
    readonly status: number,
    action: string,
  ) {
    super(
      (
        {
          401: action === 'login' ? '用户名或密码错误' : '登录已失效，请重新登录',
          403:
            action === 'invite'
              ? '服务器已关闭自助注册，请手动输入邀请码'
              : '邀请码无效或已过期，请重新获取',
          404: action === 'invite' ? '服务器尚未升级，请手动输入邀请码' : '同步服务不可用',
          409: action === 'register' ? '用户名已存在' : '其他设备已更新，稍后重试',
          413: '超出同步容量限制',
          429: '请求频繁，请稍后重试',
        } as Record<number, string>
      )[status] ?? '同步服务暂时不可用',
    )
  }
}
export interface Session {
  server: string
  name: string
  key: CryptoKey
  token: string
  expires: number
}
export function cloudApi(request: Request) {
  async function call(server: string, action: string, body: unknown, token?: string) {
    const [status, text] = await request(server, action, body, token)
    if (status !== 200) throw new ApiError(status, action)
    return JSON.parse(text) as unknown
  }
  const revision = z.number().int().nonnegative()
  return {
    async invite(server: string) {
      const data = await call(server, 'invite', {})
      return z.object({ invitation: z.string().regex(/^[0-9a-f]{32}$/) }).parse(data).invitation
    },
    async login(server: string, name: string, password: string, invitation?: string): Promise<Session> {
      const { key, proof } = await credentials(server, name, password)
      const data = await call(server, invitation === undefined ? 'login' : 'register', {
        name,
        proof,
        invitation,
      })
      const auth = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), expires: revision }).parse(data)
      return { server, name, key, ...auth }
    },
    async pull(s: Session, rev: number) {
      const reply = z
        .object({ rev: revision, vault: z.string().optional() })
        .parse(await call(s.server, 'pull', { rev }, s.token))
      if (reply.rev === rev) return
      if (reply.rev < rev || !reply.vault) throw Error('服务器版本异常，已停止同步')
      const data = await unseal(s.key, 'library:' + reply.rev, reply.vault)
      return { rev: reply.rev, data: validateCollection(data) }
    },
    async push(s: Session, rev: number, data: Collection) {
      const vault = await seal(s.key, 'library:' + (rev + 1), validateCollection(data))
      if (vault.length > 12 * 1024 * 1024) throw new ApiError(413, 'push')
      const result = await call(s.server, 'push', { rev, vault }, s.token)
      return z.object({ rev: z.literal(rev + 1) }).parse(result).rev
    },
    async logout(s: Session, all = false) {
      await call(s.server, 'logout', { all }, s.token)
    },
  }
}
