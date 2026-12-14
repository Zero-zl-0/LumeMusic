// LumeMusic protocol self-test. No network access or third-party tracks.
module.exports = {
  meta: {
    id: 'glass.diagnostic',
    name: 'LumeMusic 自检',
    version: '1.0.0',
    author: 'LumeMusic',
    homepage: 'https://example.org/',
    supportedPlatforms: ['netease'],
    qualities: ['128k'],
  },
  async search() {
    const { crypto, utils } = globalThis.$glassApi
    if (
      typeof window !== 'undefined' ||
      typeof __TAURI__ !== 'undefined' ||
      typeof fetch !== 'undefined'
    )
      throw Error('隔离检测失败')
    if (crypto.md5('abc') !== '900150983cd24fb0d6963f7d28e17f72') throw Error('MD5 检测失败')
    const key = '0123456789abcdef'
    const data = crypto.aesEncrypt('音乐', key, key, 'CBC')
    if (
      crypto.aesDecrypt(data, key, key, 'CBC') !== '音乐' ||
      utils.text(utils.buffer('中文')) !== '中文'
    )
      throw Error('编码检测失败')
    return []
  },
  async getMusicUrl() {
    throw Error('自检脚本不提供曲目')
  },
  async getLyric() {
    return { original: '', format: 'lrc' }
  },
  async getPic() {
    return this.meta.homepage
  },
}
