import { describe, expect, it } from 'vitest'
import {
  emptyCollection,
  mergeCollection,
  snapshot,
  validateCollection,
  withLocal,
} from '../src/core/cloud-library'
import { cloudApi, credentials, seal, unseal } from '../src/core/cloud-protocol'
import { serverOrigin } from '../src/adapters/cloud'
import type { Track } from '../src/core/source-engine/types'

const track = (id: string): Track => ({
  id,
  platform: 'qq',
  artist: '歌手',
  album: '专辑',
  duration: 123,
  title: '音乐' + id,
})
const list = { id: 'mix:1', title: '收藏', tracks: [track('1'), track('2')] }
const base = { ...emptyCollection(), playlists: [list], favorites: list.tracks, searches: ['A', 'B'] }

describe('云端资料库', () => {
  it('裸 IPv4 和带 HTTPS 的地址使用同一个密钥派生来源，拒绝明文和额外路径', () => {
    const ip = '203.0.113.42'
    expect(serverOrigin(ip)).toBe('https://' + ip)
    expect(serverOrigin('https://' + ip + '/')).toBe(serverOrigin(ip))
    for (const input of ['http://' + ip, ip + ':8787', ip + '/v1', 'https://alice@' + ip]) {
      expect(() => serverOrigin(input)).toThrow()
    }
  })
  it('合并并发改名、曲目新增、删除和搜索历史', () => {
    const local = {
      ...base,
      playlists: [{ ...list, title: '我的收藏', tracks: [track('2')] }],
      favorites: [track('1')],
      searches: [],
    }
    const remote = {
      ...base,
      playlists: [{ ...list, tracks: [track('3'), ...list.tracks] }],
      favorites: [track('3'), ...list.tracks],
      searches: ['C', 'A', 'B'],
    }
    expect(mergeCollection(base, local, remote)).toEqual({
      ...base,
      playlists: [{ ...list, title: '我的收藏', tracks: [track('3'), track('2')] }],
      favorites: [track('3'), track('1')],
      searches: ['C'],
    })
  })
  it('删除不复活，同时保留另一台设备新建的歌单', () => {
    const extra = { ...list, id: 'mix:2' }
    const a = { ...base, playlists: [] }
    const b = { ...base, playlists: [extra, list] }
    expect(mergeCollection(base, a, b).playlists).toEqual([extra])
  })
  it('设备本地曲目和额外字段不传输', () => {
    const local: Track = { ...track('file-secret'), platform: 'local' }
    const device = {
      ...base,
      playlists: [
        { ...list, tracks: [local, ...list.tracks] },
        { ...list, id: 'local' },
      ],
      history: [local],
      favorites: [local, ...list.tracks],
    }
    const safe = validateCollection({ ...snapshot(device), token: 'secret' })
    expect(JSON.stringify(safe)).not.toContain('secret')
    expect(withLocal(safe, device).playlists[0].tracks).toEqual([local, ...list.tracks])
    expect(() => validateCollection(device)).toThrow()
  })
  it('同账号可解密，篡改版本、换账号或篡改密文会失败', async () => {
    const pass = 'local-test-passphrase'
    const a = await credentials('https://example.org', 'alice', pass)
    const b = await credentials('https://example.org', 'alice', pass)
    const c = await credentials('https://example.org', 'bob', pass)
    expect(a.proof).toEqual(b.proof)
    expect(a.proof).not.toEqual(c.proof)
    expect(a.key.extractable).toBe(false)
    const vault = await seal(a.key, 'library:1', base)
    expect(await unseal(b.key, 'library:1', vault)).toEqual(base)
    await expect(unseal(c.key, 'library:1', vault)).rejects.toThrow()
    await expect(unseal(b.key, 'library:2', vault)).rejects.toThrow()
    await expect(
      unseal(b.key, 'library:1', (vault[0] === 'a' ? 'b' : 'a') + vault.slice(1)),
    ).rejects.toThrow()
  })
  it('同步协议仅发送密文，拒绝旧版本', async () => {
    let vault = ''
    const client = cloudApi(async (_server, action, body) => {
      if (action === 'push') {
        vault = (body as { vault: string }).vault
        expect(JSON.stringify(body)).not.toContain('收藏')
        return [200, '{"rev":1}']
      }
      return [200, JSON.stringify({ rev: 1, vault })]
    })
    const server = 'https://example.org',
      name = 'alice'
    const { key } = await credentials(server, name, 'local-test-passphrase')
    const session = { server, name, key, token: '', expires: 0 }
    await client.push(session, 0, base)
    expect(await client.pull(session, 0)).toEqual({ rev: 1, data: base })
    await expect(client.pull(session, 2)).rejects.toThrow()
  })
})
