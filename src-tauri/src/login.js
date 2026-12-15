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
    }
    if (account && logged) {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(host + ':' + account))
      account = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
    }
    if (logged && document.visibilityState === 'visible' && !window.__lumeLoginToastShown) {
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
