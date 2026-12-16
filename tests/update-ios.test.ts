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
  ios: true,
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
  asset: { name: 'LumeMusic_0.4.3_ios.ipa', size: 100 },
  message: '',
}

describe('iOS 更新', () => {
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

  it('检查到 iOS 安装包后打开提示而不是自动下载', async () => {
    mocks.checkUpdate.mockResolvedValue(info)
    await checkForUpdate()
    expect(mocks.checkUpdate).toHaveBeenCalledWith('mirror')
    expect(useUpdate.getState().open).toBe(true)
    expect(mocks.downloadUpdate).not.toHaveBeenCalled()
  })

  it('下载 IPA 后保存到文件 App 并提示签名', async () => {
    useUpdate.setState({ open: true, phase: 'idle', info })
    mocks.downloadUpdate.mockResolvedValueOnce({
      version: '0.4.3',
      name: 'LumeMusic_0.4.3_ios.ipa',
      bytes: 100,
    })
    mocks.installUpdate.mockResolvedValueOnce('文件 App / LumeMusic / LumeMusic_0.4.3_ios.ipa')
    await applyUpdate()
    expect(mocks.downloadUpdate).toHaveBeenCalledWith('mirror', expect.any(Function))
    expect(mocks.installUpdate).toHaveBeenCalledTimes(1)
    expect(useUpdate.getState().open).toBe(false)
    expect(useUpdate.getState().phase).toBe('idle')
    expect(mocks.notify).toHaveBeenCalledWith(
      'IPA 已保存到 文件 App / LumeMusic / LumeMusic_0.4.3_ios.ipa，请签名后安装',
    )
  })
})
