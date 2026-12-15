import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { LoaderCircle, Play, RefreshCw, Sparkles } from 'lucide-react'
import { Art, useCover } from './common'
import { desktop, native } from '../adapters/platform'
import type { Recommendation } from '../adapters/official'
import { dailyPlaylist, supportsDaily } from '../adapters/daily'
import { useSites } from '../accounts'
import { notify, official, play, usePlayer } from '../store'
import { message, names, platforms, type Platform } from '../core/source-engine/types'

const route = (item: Pick<Recommendation, 'platform' | 'id'>) => 'rec:' + item.platform + ':' + item.id
function countText(value?: number) {
  if (value == null) return ''
  if (value >= 100000000) return (value / 100000000).toFixed(1) + '亿'
  if (value >= 10000) return (value / 10000).toFixed(1) + '万'
  return String(value)
}
function metaText(item: Recommendation) {
  return (
    [
      item.author,
      item.playCount != null ? countText(item.playCount) + ' 播放' : '',
      item.trackCount != null ? item.trackCount + ' 首' : '',
    ]
      .filter(Boolean)
      .join(' · ') || names[item.platform]
  )
}

export function Discover({
  go,
  accounts,
}: {
  go: (id: string) => void
  accounts: () => void
}) {
  const [platform, setPlatform] = useState<Platform>('netease')
  const [hero, setHero] = useState(0)
  const [busy, setBusy] = useState<string>()
  const disabled = usePlayer((s) => s.disabled)
  const site = useSites((s) => s[platform])
  const q = useQuery({
    queryKey: ['recommend', platform, disabled],
    staleTime: 15 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      if (!native) throw new Error('平台推荐歌单需要在 LumeMusic 客户端中查看')
      if (disabled.includes(platform)) throw new Error('该平台音源已停用，可在音源管理中开启')
      return official.recommend(platform, 12)
    },
  })
  const items = q.data ?? []
  const daily = useQuery({
    queryKey: ['daily-playlist', platform],
    enabled: desktop && supportsDaily(platform),
    retry: 1,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const list = await dailyPlaylist(platform)
      if (!list.tracks.length) throw new Error('平台没有返回每日推荐歌曲')
      return list
    },
  })
  const dailyList = daily.data
  const dailyError = daily.isError ? message(daily.error) : ''
  const dailyLoading = daily.isPending || (daily.isFetching && !dailyList)
  const active = Math.min(hero, Math.max(0, items.length - 1))
  const top = items[active]
  const cover = useCover(top?.cover)
  useEffect(() => {
    setHero(0)
  }, [platform])
  useEffect(() => {
    if (hero > 0 && hero >= items.length) setHero(0)
  }, [hero, items.length])
  useEffect(() => {
    if (site?.logged) void daily.refetch()
  }, [site?.logged, platform])
  const start = async (item: Recommendation) => {
    const key = item.platform + ':' + item.id
    if (busy) return
    setBusy(key)
    try {
      const list = await official.playlist(item.platform, item.id)
      if (!list.tracks.length) throw new Error('歌单没有可播放的歌曲')
      void play(list.tracks[0], list.tracks)
    } catch (error) {
      notify(error)
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <>
      <div className="discover-head">
        <div>
          <h1>发现音乐</h1>
          <p>账号每日推荐与各平台公开推荐歌单</p>
        </div>
        <div className="tabs discover-tabs">
          {platforms.map((p) => (
            <button key={p} className={platform === p ? 'chosen' : ''} onClick={() => setPlatform(p)}>
              {names[p]}
            </button>
          ))}
        </div>
      </div>
      {desktop &&
        (supportsDaily(platform) ? (
          <section className="daily-feature">
            {dailyLoading ? (
              <>
                <div className="daily-cover daily-cover-placeholder">
                  <LoaderCircle className="animate-spin" />
                </div>
                <div className="daily-feature-copy">
                  <div className="eyebrow">
                    <Sparkles />
                    今日为你推荐
                  </div>
                  <h2>{names[platform]} · 每日推荐</h2>
                  <p>正在检测登录状态并读取账号推荐…</p>
                </div>
              </>
            ) : daily.isError ? (
              <>
                <div className="daily-cover daily-cover-placeholder">
                  <Sparkles />
                </div>
                <div className="daily-feature-copy">
                  <div className="eyebrow">
                    <Sparkles />
                    今日为你推荐
                  </div>
                  <h2>{names[platform]} · 每日推荐</h2>
                  <p>{dailyError}</p>
                  <div className="daily-feature-actions">
                    <button className="primary" onClick={accounts}>
                      去登录
                    </button>
                    <button className="sub" onClick={() => void daily.refetch()}>
                      重新检测
                    </button>
                  </div>
                </div>
              </>
            ) : dailyList ? (
              <>
                <button
                  className="daily-cover"
                  onClick={() => go('daily:' + platform)}
                  aria-label={'打开' + names[platform] + '每日推荐'}
                >
                  <Art url={dailyList.tracks[0]?.cover} track={dailyList.tracks[0]} />
                  <span className="daily-cover-play">
                    <Play fill="currentColor" />
                  </span>
                </button>
                <div className="daily-feature-copy">
                  <div className="eyebrow">
                    <Sparkles />
                    今日为你推荐
                    <span className="status-pill ok">已登录</span>
                  </div>
                  <h2>{names[platform]} · 每日推荐</h2>
                  <p>{dailyList.tracks.length} 首歌曲 · 根据你的音乐口味每天更新</p>
                  <div className="daily-feature-actions">
                    <button
                      className="primary"
                      onClick={() =>
                        dailyList.tracks.length > 0 &&
                        void play(dailyList.tracks[0], dailyList.tracks)
                      }
                    >
                      <Play fill="currentColor" />
                      立即播放
                    </button>
                    <button className="sub" onClick={() => go('daily:' + platform)}>
                      查看歌单
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </section>
        ) : (
          <p className="daily-unavailable">
            {names[platform]}网页登录暂不支持账号每日推荐，下方展示公开推荐歌单。
          </p>
        ))}
      {q.isPending ? (
        <div className="empty">
          <LoaderCircle className="animate-spin" />
          正在加载{names[platform]}推荐歌单
        </div>
      ) : q.isError ? (
        <div className="empty">
          {message(q.error)}
          <button className="sub" onClick={() => void q.refetch()}>
            重试
          </button>
        </div>
      ) : top ? (
        <>
          <section
            className={'hero h' + (active % 3)}
            style={cover ? { backgroundImage: 'url(' + cover + ')' } : undefined}
          >
            <div className="hero-copy">
              <div className="eyebrow">
                <Sparkles />
                {names[platform]} · 公开推荐
              </div>
              <button className="hero-title" onClick={() => go(route(top))}>
                {top.title}
              </button>
              <p>{metaText(top)}</p>
              <div className="hero-actions">
                <button
                  className="start"
                  disabled={busy === top.platform + ':' + top.id}
                  onClick={() => void start(top)}
                >
                  {busy === top.platform + ':' + top.id ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                  立即播放
                </button>
                <button className="sub discover-open" onClick={() => go(route(top))}>
                  查看歌单
                </button>
              </div>
            </div>
            {items.length > 1 && (
              <div className="dots">
                {items.slice(0, 3).map((item, n) => (
                  <button
                    key={item.id}
                    aria-label={'推荐第 ' + (n + 1) + ' 页'}
                    className={n === active ? 'on' : ''}
                    onClick={() => setHero(n)}
                  />
                ))}
              </div>
            )}
          </section>
          <div className="section-heading">
            <h2>{names[platform]} · 公开推荐歌单</h2>
            <button
              className="plain discover-refresh"
              disabled={q.isFetching}
              onClick={() => void q.refetch()}
            >
              <RefreshCw className={q.isFetching ? 'animate-spin' : ''} />
              刷新
            </button>
          </div>
          <div className="cards">
            {items.map((item) => {
              const key = item.platform + ':' + item.id
              return (
                <article key={key} className="card">
                  <button className="w-full text-left" onClick={() => go(route(item))}>
                    <Art url={item.cover} />
                    <strong title={item.title}>{item.title}</strong>
                    <small title={metaText(item)}>{metaText(item)}</small>
                  </button>
                  <button
                    aria-label={'播放 ' + item.title}
                    className="quick-play"
                    disabled={busy === key}
                    onClick={() => void start(item)}
                  >
                    {busy === key ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Play fill="currentColor" />
                    )}
                  </button>
                </article>
              )
            })}
          </div>
        </>
      ) : (
        <div className="empty">平台没有返回推荐歌单</div>
      )}
    </>
  )
}
