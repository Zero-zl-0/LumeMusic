;(async () => {
  const requestId = window.__lumeDailyRequest || ''
  const playlists = window.__lumePlaylists === true
  const heartbeat = window.__lumeHeartbeat === true
  window.__lumeDaily ||= {}
  const finish = (value) => {
    window.__lumeDaily[requestId] = { id: requestId, state: 'done', ...value }
  }
  setTimeout(() => delete window.__lumeDaily?.[requestId], 30000)
  try {
    const host = location.hostname
    if (heartbeat && host !== 'music.163.com') throw new Error('请先登录网易云音乐')
    let songs
    if (host === 'music.163.com') {
      songs = await neteaseDaily()
    } else if (host === 'y.qq.com') {
      songs = playlists ? await qqRecommendedLists() : await qqDaily()
    } else if (
      host === 'kugou.com' ||
      host.endsWith('.kugou.com') ||
      host === 'kuwo.cn' ||
      host.endsWith('.kuwo.cn')
    ) {
      songs = personalSections()
    } else {
      throw new Error('请先在「平台账号」中登录并打开该平台网页')
    }
    if (heartbeat && !songs?.length) throw new Error('网易云暂未返回心动推荐，请稍后再试')
    if (!Array.isArray(songs) || (!playlists && !songs.length))
      throw new Error('平台没有返回每日推荐歌曲')
    finish({ ok: true, songs: songs.slice(0, 100) })
  } catch (error) {
    finish({ ok: false, error: error && error.message ? error.message : String(error) })
  }

  // Only include links in explicitly personalized sections, never homepage charts.
  function personalSections() {
    const items = []
    for (const heading of document.querySelectorAll('h1,h2,h3,h4,[class*="title"],[class*="Title"]')) {
      if (
        !/^(为你推荐|专属推荐|猜你喜欢|个性化推荐|私人推荐|为你精选)$/.test(heading.textContent.trim())
      )
        continue
      const section = heading.closest('section') || heading.parentElement?.parentElement
      if (!section || section === document.body) continue
      for (const link of section.querySelectorAll('a[href]')) {
        const url = new URL(link.href)
        if (url.origin !== location.origin) continue
        const id = url.pathname.match(
          /\/(?:playlist_detail|playlist|special\/single|songlist)\/(\d+)/,
        )?.[1]
        if (!id) continue
        const image = link.querySelector('img')
        items.push({
          id,
          title: link.title || image?.alt || link.textContent.trim(),
          cover: image?.currentSrc || image?.src,
        })
      }
    }
    return items.slice(0, 24)
  }

  // The daily feed can contain only shortcuts. Request playlists separately
  // using the current QQ session, never the anonymous GetRecommendWhole feed.
  async function qqRecommendedLists() {
    const { playlist } = await qqMusicu({
      playlist: {
        module: 'music.playlist.PlaylistSquare',
        method: 'GetRecommendFeed',
        param: { From: 0, Size: 18 },
      },
    })
    if (!playlist?.data || Number(playlist.code ?? 0) !== 0 || Number(playlist.data.retcode ?? 0) !== 0)
      throw new Error('QQ 音乐歌单推荐请求失败')
    if (!Array.isArray(playlist.data.List)) throw new Error('QQ 音乐歌单推荐格式异常')
    return playlist.data.List.flatMap((entry) => {
      const basic = entry?.Playlist?.basic
      if (!basic?.tid || !basic.title) return []
      const cover = basic.cover
      return [
        {
          id: String(basic.tid),
          title: basic.title,
          cover: cover?.medium_url || cover?.default_url || cover?.big_url || cover?.small_url,
          author: basic.creator?.nick,
          trackCount: basic.song_cnt,
          playCount: basic.play_cnt,
        },
      ]
    })
  }

  function cookieValue(name) {
    const match = document.cookie.match(
      new RegExp('(?:^|;\\s*)' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'),
    )
    return match ? match[1] : ''
  }

  function randomSecret() {
    const base = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    let out = ''
    for (let i = 0; i < 16; i++) out += base[bytes[i] % base.length]
    return out
  }

  async function aesEncrypt(text, key) {
    const encoder = new TextEncoder()
    const material = await crypto.subtle.importKey(
      'raw',
      encoder.encode(key),
      { name: 'AES-CBC' },
      false,
      ['encrypt'],
    )
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-CBC', iv: encoder.encode('0102030405060708') },
      material,
      encoder.encode(text),
    )
    const bytes = new Uint8Array(encrypted)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
    return btoa(binary)
  }

  function rsaEncrypt(text) {
    const modulus =
      'e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7'
    const bytes = new TextEncoder().encode(text)
    let hex = ''
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0')
    const digits = [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n, 14n, 15n]
    const fromHex = (value) => {
      let number = 0n
      for (let i = 0; i < value.length; i++) {
        const index = parseInt(value[i], 16)
        if (index < 0) throw new Error('invalid hex')
        number = number * 16n + digits[index]
      }
      return number
    }
    let base = fromHex(hex)
    let exp = 65537n
    const mod = fromHex(modulus)
    let result = 1n
    while (exp > 0n) {
      if (exp & 1n) result = (result * base) % mod
      base = (base * base) % mod
      exp >>= 1n
    }
    return result.toString(16).padStart(256, '0')
  }

  // Resolve the account's own liked playlist inside the signed-in WebView.
  // A subscribed playlist can also have specialType 5, so check its owner.
  async function neteaseHeartbeat(uid) {
    if (!/^[1-9]\d{0,19}$/.test(uid)) throw new Error('请重新登录网易云音乐')
    const request = async (path, fields) => {
      const response = await fetch('https://music.163.com/api/' + path, {
        credentials: 'include',
        ...(fields && {
          method: 'POST',
          body: new URLSearchParams({ ...fields, csrf_token: cookieValue('__csrf') }),
        }),
      })
      if (!response.ok) throw new Error('心动模式请求失败 (' + response.status + ')')
      const data = await response.json()
      if (data.code === 301 || data.code === 302) throw new Error('请重新登录网易云音乐')
      if (data.code !== 200) throw new Error(data.message || data.msg || '网易云心动模式暂不可用')
      return data
    }
    const lists = await request('user/playlist/?uid=' + uid + '&offset=0&limit=100')
    const liked = lists.playlist?.find(
      (list) => Number(list?.specialType) === 5 && String(list.userId ?? list.creator?.userId) === uid,
    )
    if (!liked || !/^[1-9]\d{0,19}$/.test(liked.id)) throw new Error('未找到你的网易云「我喜欢的音乐」歌单')
    const { playlist } = await request('v6/playlist/detail?id=' + liked.id + '&n=1&s=0')
    const seeds = (playlist?.trackIds?.length ? playlist.trackIds : playlist?.tracks || [])
      .map((song) => song?.id)
      .filter((id) => /^[1-9]\d{0,19}$/.test(id))
    if (!seeds.length) throw new Error('先在网易云音乐喜欢几首歌，再来开启心动模式')
    const songId = seeds[Math.floor(Math.random() * seeds.length)]
    const result = await request('playmode/intelligence/list', {
      playlistId: liked.id,
      songId,
      sid: songId,
      startMusicId: songId,
      type: 'fromPlayOne',
      count: 30,
    })
    const rows = Array.isArray(result.data) ? result.data : result.data?.songs
    return (rows || [])
      .map((item) => item?.songInfo ?? item?.song ?? item)
      .filter((song) => song?.id && song.name)
      .slice(0, 30)
  }

  async function neteaseDaily() {
    const accountResponse = await fetch('https://music.163.com/api/nuser/account/get', {
      credentials: 'include',
    })
    if (!accountResponse.ok) throw new Error('账号状态暂时无法确认')
    {
      const account = await accountResponse.json()
      if (!account || !account.account) throw new Error('请先在「平台账号」中登录网易云音乐')
      if (heartbeat) return neteaseHeartbeat(String(account.account.id ?? account.profile?.userId))
    }
    const secret = randomSecret()
    const text = JSON.stringify({ csrf_token: cookieValue('__csrf') })
    const params = await aesEncrypt(await aesEncrypt(text, '0CoJUm6Qyw8W8jud'), secret)
    const encSecKey = rsaEncrypt(secret.split('').reverse().join(''))
    const body = new URLSearchParams({ params, encSecKey })
    const response = await fetch(
      'https://music.163.com/weapi/' +
        (playlists ? 'v1/discovery/recommend/resource' : 'v3/discovery/recommend/songs'),
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
    )
    if (!response.ok) throw new Error('网易云每日推荐请求失败 (' + response.status + ')')
    const data = await response.json()
    if (data.code === 301 || data.code === 302) throw new Error('请先在「平台账号」中登录网易云音乐')
    if (data.code !== 200)
      throw new Error(data.message || data.msg || '网易云每日推荐失败 (' + data.code + ')')
    if (playlists)
      return (data.recommend || []).map((item) => ({
        id: String(item.id),
        title: item.name,
        cover: item.picUrl || item.coverImgUrl,
        author: item.creator?.nickname,
        trackCount: item.trackCount,
        playCount: item.playcount ?? item.playCount,
      }))
    return (data.data && (data.data.dailySongs || data.data.recommendSongs || data.data.songs)) || []
  }

  function gtk(key) {
    let hash = 5381
    for (let i = 0; i < key.length; i++) hash = (hash + ((hash << 5) + key.charCodeAt(i))) | 0
    return hash & 0x7fffffff
  }

  function qqCookieValue(cookies, names) {
    for (const name of names) if (cookies[name]) return cookies[name]
    return ''
  }

  async function qqMusicu(entries) {
    const cookies = {}
    document.cookie.split(';').forEach((part) => {
      const index = part.indexOf('=')
      if (index <= 0) return
      const name = part.slice(0, index).trim()
      let value = part.slice(index + 1).trim()
      try {
        value = decodeURIComponent(value)
      } catch {}
      cookies[name] = value
    })
    const key = qqCookieValue(cookies, ['qm_keyst', 'qqmusic_key', 'musickey'])
    const rawUin = qqCookieValue(cookies, ['musicid', 'uin', 'wxuin', 'qqmusic_uin'])
    const digits = rawUin.replace(/^[oO]0*/, '')
    const uin = digits || rawUin || '0'
    if (!key || uin === '0') throw new Error('请先登录 QQ 音乐')
    const hash = gtk(key)
    const comm = {
      cv: 4747474,
      ct: 24,
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      notice: 0,
      platform: 'yqq.json',
      needNewCode: 1,
      uin,
      g_tk: hash,
      g_tk_new_20200303: hash,
    }
    const loginType = Number(cookies.tmeLoginType || 0)
    if (key && loginType) {
      comm.authst = key
      comm.tmeLoginType = loginType
    }
    const response = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comm, ...entries }),
    })
    if (!response.ok) throw new Error('QQ 音乐推荐请求失败 (' + response.status + ')')
    const data = await response.json()
    if (Number(data.code || 0) !== 0) throw new Error('QQ 音乐推荐请求失败 (' + data.code + ')')
    for (const name of Object.keys(entries)) {
      const node = data[name]
      if (node && Number(node.code) === 1000) throw new Error('请先在「平台账号」中登录 QQ 音乐')
      if (node && node.data && Number(node.data.retcode) === 104009)
        throw new Error('请先在「平台账号」中登录 QQ 音乐')
    }
    return data
  }

  function findDailyCard(value) {
    let found = null
    const visit = (node, depth) => {
      if (found || !node || typeof node !== 'object' || depth > 8) return
      if (Array.isArray(node)) {
        for (const item of node) {
          visit(item, depth + 1)
          if (found) return
        }
        return
      }
      const title = typeof node.title === 'string' ? node.title : ''
      if (node.id && (title.includes('每日') || title.includes('30首'))) {
        found = node
        return
      }
      for (const key of Object.keys(node)) visit(node[key], depth + 1)
    }
    visit(value, 0)
    return found
  }

  async function qqDaily() {
    const feed = await qqMusicu({
      feed: {
        module: 'music.recommend.RecommendFeed',
        method: 'get_recommend_feed',
        param: { direction: 0, page: 1, v_cache: [], v_uniq: [], s_num: 0 },
      },
    })
    const card = findDailyCard(feed.feed && feed.feed.data)
    if (!card) throw new Error('未找到 QQ 音乐每日推荐歌单，可能未登录或平台页面已调整')
    const id = String(card.id)
    const detail = await qqMusicu({
      req: {
        module: 'music.srfDissInfo.aiDissInfo',
        method: 'uniform_get_Dissinfo',
        param: {
          disstid: Number(id),
          userinfo: 1,
          tag: 1,
          orderlist: 1,
          song_begin: 0,
          song_num: 100,
          onlysonglist: 0,
        },
      },
    })
    const node = detail.req || {}
    if (Number(node.code || 0) !== 0) throw new Error('QQ 音乐每日推荐歌单加载失败 (' + node.code + ')')
    const data = node.data || {}
    return data.songlist || data.songList || []
  }
})()
