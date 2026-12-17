;(async () => {
  const requestId = window.__lumeLoginRequest || ''
  let account = '',
    avatar = '',
    nickname = ''
  const finish = (logged) => {
    window.__lumeLogin = {
      id: requestId,
      state: 'done',
      logged,
      ...(logged ? { account, avatar, nickname } : {}),
    }
  }
  window.__lumeLogin = { id: requestId, state: 'pending' }
  function gtk(key) {
    let hash = 5381
    for (let i = 0; i < key.length; i++) hash = (hash + ((hash << 5) + key.charCodeAt(i))) | 0
    return hash & 0x7fffffff
  }
  try {
    const host = location.hostname
    let logged = false
    if (host === 'music.163.com') {
      const response = await fetch('https://music.163.com/api/nuser/account/get', {
        credentials: 'include',
      })
      if (!response.ok) throw new Error('account unavailable')
      {
        const data = await response.json()
        logged = !!data?.account
        account = String(data.account?.id || data.profile?.userId || '')
        nickname = data.profile?.nickname || ''
        avatar = data.profile?.avatarUrl || ''
      }
    } else {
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
      const value = (names) => {
        for (const name of names) if (cookies[name]) return cookies[name]
        return ''
      }
      const text = document.body ? document.body.innerText.slice(0, 50000) : ''
      const loggedOutText = /退出登录|退出账号|注销登录/.test(text)
      const qqKey = value(['qm_keyst', 'qqmusic_key', 'musickey'])
      const qqUin = value(['musicid', 'uin', 'wxuin', 'qqmusic_uin']).replace(/^[oO]0*/, '')
      const profile = document.querySelector(
        '.top_login__cover, .mod_top_login img, .top_login__user img, .user_info img, .userInfo img, .login_user img, .userHead img, header [class*="avatar"] img, header img[class*="avatar"], .user-photo img, .userPic img',
      )
      avatar = profile?.currentSrc || profile?.src || ''
      nickname = profile?.title || profile?.alt || ''
      account = host === 'y.qq.com' ? qqUin : value(['userid', 'uid', 'user_id', 'kugou_uid'])
      logged =
        loggedOutText ||
        (host.endsWith('qq.com') ? !!qqKey && !!qqUin && qqUin !== '0' : false) ||
        (host.endsWith('kugou.com') ? !!account && account !== '0' : false) ||
        (host.endsWith('kuwo.cn') ? !!account && account !== '0' : false)
      if (logged && host === 'y.qq.com' && qqKey && qqUin) {
        try {
          const hash = gtk(qqKey)
          const comm = {
            cv: 4747474,
            ct: 24,
            format: 'json',
            inCharset: 'utf-8',
            outCharset: 'utf-8',
            notice: 0,
            platform: 'yqq.json',
            needNewCode: 1,
            uin: qqUin,
            g_tk: hash,
            g_tk_new_20200303: hash,
          }
          const loginType = Number(cookies.tmeLoginType || 0)
          if (loginType) {
            comm.authst = qqKey
            comm.tmeLoginType = loginType
          }
          const response = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              comm,
              info: {
                module: 'userInfo.BaseUserInfoServer',
                method: 'get_user_baseinfo_v2',
                param: { vec_uin: [qqUin] },
              },
            }),
          })
          if (response.ok) {
            const body = await response.json()
            const user = body?.info?.data?.map_userinfo?.[qqUin]
            if (user?.headurl) avatar = String(user.headurl)
            if (user?.nick) nickname = String(user.nick)
          }
        } catch {}
        if (!avatar && /^\d+$/.test(qqUin)) {
          avatar =
            'https://q.qlogo.cn/headimg_dl?dst_uin=' + encodeURIComponent(qqUin) + '&spec=640'
        }
      }
    }
    if (avatar) {
      try {
        const url = new URL(avatar, location.origin)
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          // QQ's API often returns thirdqq.qlogo.cn, which is a CNAME of
          // q.qlogo.cn but some Windows WebView/network paths reset TLS
          // connections to the CNAME host. Use the canonical host directly.
          if (url.hostname === 'thirdqq.qlogo.cn') url.hostname = 'q.qlogo.cn'
          avatar = url.protocol === 'http:' ? url.href.replace(/^http:/i, 'https:') : url.href
        } else avatar = ''
      } catch {
        avatar = ''
      }
    }
    if (account && logged) {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(host + ':' + account))
      account = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
    }
    if (
      logged &&
      !window.__lumeNativeToast &&
      document.visibilityState === 'visible' &&
      !window.__lumeLoginToastShown
    ) {
      window.__lumeLoginToastShown = true
      const toast = document.createElement('div')
      toast.textContent = '✓ 已登录，可返回 LumeMusic 查看专属推荐'
      Object.assign(toast.style, {
        position: 'fixed',
        left: '50%',
        bottom: '28px',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        padding: '11px 18px',
        borderRadius: '999px',
        background: '#17192c',
        color: '#fff',
        font: '14px/1.4 system-ui, sans-serif',
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.35)',
        pointerEvents: 'none',
        transition: 'opacity 0.3s',
      })
      document.documentElement.appendChild(toast)
      setTimeout(() => {
        toast.style.opacity = '0'
        setTimeout(() => toast.remove(), 350)
      }, 4500)
    } else if (!logged) {
      window.__lumeLoginToastShown = false
    }
    finish(logged)
  } catch {
    finish(null)
  }
})()
