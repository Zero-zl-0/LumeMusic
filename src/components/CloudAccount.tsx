import { useState } from 'react'
import { Cloud, RefreshCw } from 'lucide-react'
import { signIn, signOut, sync, useCloud } from '../cloud'
import { api, defaultServer, serverIp } from '../adapters/cloud'
import { ApiError } from '../core/cloud-protocol'
import './cloud.css'

export function CloudAccount() {
  const { name, server, busy, problem, message } = useCloud()
  const [signup, setSignup] = useState(false)
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [invite, setInvite] = useState('')
  const [fetching, setFetching] = useState(false)
  const [inviteStatus, setInviteStatus] = useState('')
  async function getInvite() {
    if (fetching || busy) return
    setFetching(true)
    setInviteStatus('')
    try {
      setInvite(await api.invite(defaultServer))
      setInviteStatus('已填入一次性邀请码，请在 5 分钟内完成注册。')
    } catch (error) {
      setInviteStatus(
        error instanceof ApiError ? error.message : '获取失败，请检查网络后重试或手动填写。',
      )
    } finally {
      setFetching(false)
    }
  }
  return (
    <section className="cloud-account" aria-label="LumeMusic 账号">
      <div className="cloud-heading">
        <Cloud size={19} />
        <strong>{name ?? 'LumeMusic 账号'}</strong>
        {!name && (
          <button
            className="sub"
            disabled={fetching}
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            {open ? '收起' : '登录 / 注册'}
          </button>
        )}
      </div>
      <p className="hint">
        {server && (
          <>
            {server}
            <br />
          </>
        )}
        加密同步歌单、收藏、播放与搜索历史。本地音频和平台登录凭据仅保留在原设备。
      </p>
      {name ? (
        <div className="cloud-buttons">
          {confirm ? (
            <>
              <button
                className="sub"
                disabled={busy}
                onClick={() => {
                  setConfirm(false)
                  void signOut()
                }}
              >
                退出本机
              </button>
              <button
                className="sub"
                disabled={busy}
                onClick={() => {
                  setConfirm(false)
                  void signOut(true)
                }}
              >
                退出所有设备
              </button>
              <button className="sub" disabled={busy} onClick={() => setConfirm(false)}>
                取消
              </button>
            </>
          ) : (
            <>
              <button className="sub" disabled={busy} onClick={() => void sync()}>
                <RefreshCw size={15} className={busy ? 'animate-spin' : ''} />
                立即同步
              </button>
              <button className="sub" disabled={busy} onClick={() => setConfirm(true)}>
                退出登录
              </button>
            </>
          )}
        </div>
      ) : (
        open && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (busy || fetching) return
              const form = e.currentTarget
              const data = new FormData(form)
              const value = (key: string) => String(data.get(key) ?? '')
              const password = value('password')
              ;(form.elements.namedItem('password') as HTMLInputElement).value = ''
              void signIn(
                value('name'),
                password,
                signup ? value('invite') : undefined,
                data.has('merge'),
                data.has('trust'),
              )
              setInviteStatus('')
            }}
          >
            <input name="server" aria-label="同步服务器" value={serverIp} readOnly />
            <input
              name="name"
              aria-label="用户名"
              placeholder="用户名 · 3–32 位字母、数字或下划线"
              required
              minLength={3}
              maxLength={32}
              autoComplete="username"
              autoCapitalize="none"
              pattern="[A-Za-z0-9_]+"
            />
            <input
              name="password"
              aria-label="密码"
              type="password"
              placeholder="密码 · 至少 12 位"
              required
              minLength={12}
              maxLength={128}
              autoComplete={signup ? 'new-password' : 'current-password'}
            />
            {signup && (
              <>
                <div className="cloud-invite">
                  <input
                    name="invite"
                    type="password"
                    aria-label="邀请码"
                    placeholder="服务器邀请码"
                    value={invite}
                    readOnly={fetching}
                    onChange={(event) => {
                      setInvite(event.target.value)
                      setInviteStatus('')
                    }}
                    required
                    autoComplete="off"
                  />
                  <button type="button" className="sub" disabled={busy || fetching} onClick={getInvite}>
                    {fetching ? '获取中…' : '获取邀请码'}
                  </button>
                </div>
                {inviteStatus && <small role="status">{inviteStatus}</small>}
                <p className="hint">请妥善保存密码。遗忘密码后无法解密云端数据。</p>
              </>
            )}
            <label>
              <input type="checkbox" name="merge" />
              将本机资料合并到此账号并上传
            </label>
            <label>
              <input type="checkbox" name="trust" />
              在这台受信任的设备上保持登录 30 天
            </label>
            <div className="cloud-buttons">
              <button type="submit" className="primary" disabled={busy || fetching}>
                {signup ? '创建账号' : '登录'}
              </button>
              <button
                type="button"
                className="sub"
                disabled={busy || fetching}
                onClick={() => {
                  setSignup(!signup)
                  setInvite('')
                  setInviteStatus('')
                }}
              >
                {signup ? '已有账号，去登录' : '注册新账号'}
              </button>
            </div>
          </form>
        )
      )}
      {message && (
        <small role="status" className={problem ? 'cloud-error' : ''}>
          {message}
        </small>
      )}
    </section>
  )
}
