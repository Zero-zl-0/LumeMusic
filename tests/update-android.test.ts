import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  checkUpdate: vi.fn(),
  downloadUpdate: vi.fn(),
  installUpdate: vi.fn(),
  notify: vi.fn(),
  player: { updateSource: 'mirror' as 'github' | 'mirror', autoUpdate: true },
}))
vi.mock('../src/adapters/update', () => ({
  checkUpdate: (...args: unknown[]) => mocks.checkUpdate(...args),
  downloadUpdate: (...args: unknown[]) => mocks.downloadUpdate(...args),
  installUpdate: (...args: unknown[]) => mocks.installUpdate(...args),
}))
vi.mock('../src/adapters/platform', () => ({
  native: true,
  desktop: false,
  mobile: true,
  ios: false,
}))
vi.mock('../src/store', () => ({
  notify: (...args: unknown[]) => mocks.notify(...args),
  usePlayer: { getState: () => mocks.player },
}))

import { checkForUpdate, useUpdate } from '../src/update'

const info = {
  current: '0.4.2',
  latest: '0.4.3',
  available: true,
  notes: '',
  url: 'https://github.com/Zero-zl-0/LumeMusic/releases/tag/v0.4.3',
  publishedAt: '',
  asset: { name: 'LumeMusic_0.4.3_android.apk', size: 100 },
  message: '',
}

describe('Android 更新', () => {
  beforeEach(() => {
    for (const mock of [mocks.checkUpdate, mocks.downloadUpdate, mocks.installUpdate, mocks.notify])
      mock.mockReset()
    mocks.player.updateSource = 'mirror'
    mocks.player.autoUpdate = true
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

  it('手动检查允许先查看更新内容，即使启动时启用了自动安装', async () => {
    mocks.checkUpdate.mockResolvedValue({ ...info, notes: '更新内容' })
    await checkForUpdate(true)
    expect(useUpdate.getState()).toMatchObject({ open: true, info: { notes: '更新内容' } })
    expect(mocks.downloadUpdate).not.toHaveBeenCalled()
  })

  it('启动时检查到新版本后按当前更新源自动下载并安装', async () => {
    mocks.checkUpdate.mockResolvedValue(info)
    mocks.downloadUpdate.mockResolvedValueOnce({
      version: '0.4.3',
      name: 'LumeMusic_0.4.3_android.apk',
      bytes: 100,
    })
    mocks.installUpdate.mockResolvedValueOnce('')
    await checkForUpdate()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.checkUpdate).toHaveBeenCalledWith('mirror')
    expect(mocks.downloadUpdate).toHaveBeenCalledWith('mirror', expect.any(Function))
    expect(mocks.installUpdate).toHaveBeenCalledTimes(1)
    expect(useUpdate.getState().open).toBe(false)
    expect(useUpdate.getState().phase).toBe('idle')
  })
})
