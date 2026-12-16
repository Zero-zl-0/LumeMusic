import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
  isTauri: () => true,
  Channel: class {
    onmessage?: (value: unknown) => void
  },
}))
vi.mock('../src/adapters/platform', () => ({ native: true }))

import {
  checkUpdate,
  downloadUpdate,
  installUpdate,
  updateSourceHint,
  updateSources,
} from '../src/adapters/update'

describe('更新源参数', () => {
  beforeEach(() => mocks.invoke.mockReset())

  it('检查和下载更新会传递更新源并转发进度', async () => {
    mocks.invoke.mockResolvedValueOnce({ available: false })
    await checkUpdate('mirror')
    expect(mocks.invoke).toHaveBeenLastCalledWith('update_check', { source: 'mirror' })
    await checkUpdate()
    expect(mocks.invoke).toHaveBeenLastCalledWith('update_check', { source: 'github' })
    mocks.invoke.mockResolvedValueOnce({
      version: '0.4.3',
      name: 'LumeMusic_0.4.3_ios.ipa',
      bytes: 3,
    })
    const report = vi.fn()
    const done = await downloadUpdate('mirror', report)
    expect(done.name).toBe('LumeMusic_0.4.3_ios.ipa')
    const [command, args] = mocks.invoke.mock.calls.at(-1)!
    expect(command).toBe('update_download')
    expect(args.source).toBe('mirror')
    args.progress.onmessage({ received: 2, total: 3 })
    expect(report).toHaveBeenCalledWith({ received: 2, total: 3 })
  })

  it('安装返回原生端给出的保存说明', async () => {
    mocks.invoke.mockResolvedValueOnce('文件 App / LumeMusic / a.ipa')
    await expect(installUpdate()).resolves.toBe('文件 App / LumeMusic / a.ipa')
    expect(mocks.invoke).toHaveBeenLastCalledWith('update_install')
    expect(updateSources.map(([key]) => key)).toEqual(['github', 'mirror'])
    expect(updateSourceHint).toContain('gh-proxy.com')
  })
})
