;(() => {
  const hosts = ['music.163.com', 'y.qq.com', 'www.kugou.com', 'www.kuwo.cn']
  if (!hosts.includes(location.hostname)) return []
  const docs = [document]
  const frame = document.getElementById('g_iframe')
  try {
    if (frame?.contentDocument) docs.push(frame.contentDocument)
  } catch {}
  const ids = new Set()
  // NetEase's My Music page is an iframe app and its DOM classes change often.
  // Read the same account API that the page uses instead; this also works
  // when the user is on the profile page rather than the playlist tab.
  if (location.hostname === 'music.163.com') {
    try {
      const get = (url) => {
        const xhr = new XMLHttpRequest()
        xhr.open('GET', url, false)
        xhr.withCredentials = true
        xhr.send()
        if (xhr.status < 200 || xhr.status >= 300) return null
        return JSON.parse(xhr.responseText)
      }
      const account = get('/api/nuser/account/get')
      const uid = account?.account?.id ?? account?.profile?.userId
      if (uid) {
        const data = get(
          '/api/user/playlist/?uid=' +
            encodeURIComponent(uid) +
            '&offset=0&limit=1000&includeVideo=true',
        )
        if (data?.code === 200) {
          for (const list of data.playlist ?? []) {
            if (/^\d{1,20}$/.test(String(list?.id))) ids.add(String(list.id))
            if (ids.size >= 500) break
          }
        }
      }
    } catch {}
  }
  for (const doc of docs) {
    const route = doc.location.pathname + doc.location.hash
    const personal =
      /\/(?:my|mymusic|my_music|profile|personal|usercenter|myplaylist|myFavorite)(?:[/?#]|$)/i.test(
        route,
      )
    if (!personal) continue
    const netease = location.hostname === 'music.163.com'
    const links = netease
      ? doc.querySelectorAll(
          ':is(.n-minelst, #user-playlist, .n-minelst-1, .g-sd3, .n-minelst-2) :is(li[data-res-id],li[data-id],a[href*="playlist"])',
        )
      : doc.querySelectorAll('a[href]')
    for (const item of links) {
      if (!item.getClientRects().length) continue
      const href = item.getAttribute('href')
      if (href) {
        try {
          if (new URL(href, doc.location.href).hostname !== location.hostname) continue
        } catch {
          continue
        }
      }
      const id =
        (netease && (item.getAttribute('data-res-id') || item.getAttribute('data-id'))) ||
        href?.match(
          /(?:\/(?:playlist|playlist_detail|playsquare|special\/single)\/|\/playlist\?id=)(\d{1,20})(?!\d)/i,
        )?.[1]
      if (id && /^\d{1,20}$/.test(id)) ids.add(id)
      if (ids.size >= 500) break
    }
  }
  return Array.from(ids)
})()
