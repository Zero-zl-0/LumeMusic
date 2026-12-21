import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  checkUpdate: vi.fn(),
  downloadUpdate: vi.fn(),
  installUpdate: vi.fn(),
  notify: vi.fn(),
  player: { updateSource: 'mirror' as 'github' | 'mirror', autoUpdate: false },
}))
vi.mock('../src/adapters/update', () => ({
  checkUpdate: (...args: unknown[]) => mocks.checkUpdate(...args),
  downloadUpdate: (...args: unknown[]) => mocks.downloadUpdate(...args),
  installUpdate: (...args: unknown[]) => mocks.installUpdate(...args),
}))
vi.mock('../src/adapters/platform', () => ({
  native: true,
  desktop: true,
  mobile: false,
  ios: false,
}))
vi.mock('../src/store', () => ({
  notify: (...args: unknown[]) => mocks.notify(...args),
  usePlayer: { getState: () => mocks.player },
}))

import { applyUpdate, checkForUpdate, useUpdate } from '../src/update'

const info = {
  current: '0.4.2',
  latest: '0.4.3',
  available: true,
  notes: '',
  url: 'https://github.com/Zero-zl-0/LumeMusic/releases/tag/v0.4.3',
  publishedAt: '',
  asset: { name: 'LumeMusic_0.4.3_x64-setup.exe', size: 100 },
  message: '',
}

describe('更新流程', () => {
  beforeEach(() => {
    for (const mock of [mocks.checkUpdate, mocks.downloadUpdate, mocks.installUpdate, mocks.notify])
      mock.mockReset()
    mocks.player.updateSource = 'mirror'
    useUpdate.setState({
      open: false,
      checking: false,
      phase: 'idle',
      info: undefined,
      error: undefined,
      received: 0,
      total: 0,
    })
  })

  it('检查更新使用当前更新源并打开提示', async () => {
    mocks.checkUpdate.mockResolvedValue(info)
    await checkForUpdate(true)
    expect(mocks.checkUpdate).toHaveBeenCalledWith('mirror')
    expect(useUpdate.getState().open).toBe(true)
    expect(useUpdate.getState().total).toBe(100)
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('缺少本平台安装包时仍可阅读更新内容，但不能下载', async () => {
    const pending = { ...info, asset: null, notes: '新增通知栏播放控制', message: '还没有提供安装包' }
    mocks.checkUpdate.mockResolvedValue(pending)
    await checkForUpdate(true)
    expect(useUpdate.getState()).toMatchObject({ open: true, checking: false, info: pending })
    await applyUpdate()
    expect(mocks.downloadUpdate).not.toHaveBeenCalled()
  })

  it('已是最新版本时启动检查保持安静，手动检查显示当前版本说明', async () => {
    const current = { ...info, current: info.latest, available: false, notes: '优化播放', asset: null }
    mocks.checkUpdate.mockResolvedValue(current)
    await checkForUpdate()
    expect(useUpdate.getState().open).toBe(false)
    await checkForUpdate(true)
    expect(useUpdate.getState()).toMatchObject({ open: true, info: current, total: 0 })
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('下载更新使用当前更新源并调用安装', async () => {
    mocks.player.updateSource = 'github'
    useUpdate.setState({ open: true, phase: 'idle', info, total: 100 })
    mocks.downloadUpdate.mockImplementationOnce(
      async (_source: string, report: (progress: unknown) => void) => {
        report({ received: 50, total: 100 })
        return { version: '0.4.3', name: 'a.exe', bytes: 100 }
      },
    )
    mocks.installUpdate.mockResolvedValueOnce('')
    await applyUpdate()
    expect(mocks.downloadUpdate).toHaveBeenCalledWith('github', expect.any(Function))
    expect(mocks.installUpdate).toHaveBeenCalledTimes(1)
    expect(useUpdate.getState().phase).toBe('installing')
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('下载失败时保留错误并可重试', async () => {
    useUpdate.setState({ open: true, phase: 'idle', info })
    mocks.downloadUpdate.mockRejectedValueOnce(new Error('无法连接更新服务器'))
    await applyUpdate()
    expect(useUpdate.getState().error).toContain('无法连接更新服务器')
    expect(useUpdate.getState().phase).toBe('idle')
    expect(mocks.installUpdate).not.toHaveBeenCalled()
  })

  it('检查失败时手动检查给出提示', async () => {
    mocks.checkUpdate.mockRejectedValueOnce(new Error('全部失败'))
    await checkForUpdate(true)
    expect(mocks.notify).toHaveBeenCalledWith('检查更新失败 · 全部失败')
    expect(useUpdate.getState().checking).toBe(false)
  })
})
