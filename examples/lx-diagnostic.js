/**
 * @name LumeMusic LX 自检
 * @version 1.0.0
 * @author LumeMusic
 * @description 只验证协议和桥接，不提供在线曲库
 */
const { EVENT_NAMES, on, send, utils } = globalThis.lx
if (utils.buffer.bufToString(utils.buffer.from('音乐')) !== '音乐') throw Error('字节转换失败')
on(EVENT_NAMES.request, async ({ source, action, info }) => {
  if (source !== 'wy' || action !== 'musicUrl' || !info.musicInfo.songmid) throw Error('歌曲参数无效')
  throw Error('离线协议自检不提供歌曲地址')
})
send(EVENT_NAMES.inited, {
  sources: {
    wy: {
      name: '网易云音乐',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: ['128k', '320k', 'flac', 'flac24bit'],
    },
  },
})
