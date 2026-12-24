import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  LoaderCircle,
  Play,
  RefreshCw,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  UserRound,
  Headphones,
  HeartPulse,
  ListMusic,
} from 'lucide-react'
import { Art, useCover } from './common'
import { useHorizontalSwipe } from './mobileGestures'
import { native } from '../adapters/platform'
import type { Recommendation } from '../adapters/official'
import { dailyPlaylist, heartbeatQuery, supportsDaily } from '../adapters/daily'
import { accountMixes, personalRecommendations } from '../adapters/personal'
import type { Playlist } from '../core/playlist/importer'
import { useSites, restoreProfile, visit } from '../accounts'
import { notify, official, play, profileId, state, usePlayer } from '../store'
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

type Card = Recommendation & { list?: Playlist }
let selected: Platform | undefined

function HeartbeatEntry({ open, revision }: { open: () => void; revision?: number }) {
  // Fetch only on a deliberate action. The details page reuses this exact batch.
  const batch = useQuery({ ...heartbeatQuery(revision), enabled: false })
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const start = async () => {
    const owner = profileId()
    const current = state().current
    const { data, error } = await batch.refetch({ cancelRefetch: false })
    const site = useSites.getState().netease
    if (
      !mounted.current ||
      owner !== profileId() ||
      !site?.logged ||
      site.revision !== revision ||
      current !== state().current ||
      state().loading ||
      state().disabled.includes('netease')
    )
      return
    if (error || !data) return notify(error || '暂时没有可用的心动推荐')
    void play(data.tracks[0], data.tracks)
  }
  return (
    <div className="heartbeat-entry">
      <button className="heartbeat-open" onClick={open}>
        <span className="heartbeat-symbol">
          <HeartPulse />
        </span>
        <span>
          <strong>
            心动模式 <ChevronRight />
          </strong>
          <small>根据「我喜欢的音乐」推荐</small>
        </span>
      </button>
      <button
        className="heartbeat-play"
        aria-label="播放心动模式"
        disabled={batch.isFetching}
        onClick={start}
      >
        {batch.isFetching ? <LoaderCircle className="animate-spin" /> : <Play fill="currentColor" />}
      </button>
    </div>
  )
}

function PlatformAvatar({ url, name }: { url?: string; name?: string }) {
  const src = useCover(url)
  const [failed, setFailed] = useState<string>()
  return (
    <span className="platform-avatar" aria-hidden="true">
      {src && failed !== src ? (
        <img src={src} alt="" onError={() => setFailed(src)} />
      ) : name ? (
        Array.from(name)[0]
      ) : (
        <UserRound />
      )}
    </span>
  )
}

export function Discover({ go, accounts }: { go: (id: string) => void; accounts: () => void }) {
  const [choice, setPlatform] = useState<Platform | undefined>(selected)
  const [hero, setHero] = useState(0)
  const [busy, setBusy] = useState<string>()
  const sessions = useSites()
  const platform = choice ?? platforms.find((p) => sessions[p]?.logged) ?? 'netease'
  const choosePlatform = (next: Platform) => {
    selected = next
    setPlatform(next)
  }
  const swipe = useHorizontalSwipe((direction) => {
    const index = platforms.indexOf(platform)
    choosePlatform(platforms[(index + direction + platforms.length) % platforms.length])
  })
  const site = sessions[platform]
  const personal = !!site?.logged
  const checking =
    native &&
    (site?.logged === undefined ||
      (!choice && !personal && platforms.some((p) => sessions[p]?.checking)))
  const disabled = usePlayer((s) => s.disabled.includes(platform))
  const library = usePlayer((s) => s.playlists)
  useEffect(() => {
    for (const p of platforms) void restoreProfile(p)
  }, [])
  useEffect(() => setHero(0), [platform, site?.revision])
  const q = useQuery({
    queryKey: ['recommend', platform, personal ? 'account' : 'public', site?.revision],
    enabled: !checking && !disabled,
    staleTime: 15 * 60 * 1000,
    retry: 1,
    queryFn: () => {
      if (!native) throw new Error('请在客户端中查看推荐歌单')
      return personal ? personalRecommendations(platform) : official.recommend(platform, 15)
    },
  })
  const hasDaily = personal && supportsDaily(platform) && !disabled
  const daily = useQuery({
    queryKey: ['daily-playlist', platform, site?.revision],
    enabled: hasDaily,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    queryFn: () => dailyPlaylist(platform),
  })
  const mixes = useMemo(
    () => accountMixes(platform, site?.synced, library),
    [platform, site?.synced, library],
  )
  const local = personal && !q.isPending && !q.data?.length && mixes.length > 0
  const cards: Card[] =
    disabled || checking
      ? []
      : local
        ? mixes.map((list) => ({
            platform,
            id: list.id,
            title: list.title,
            cover: list.tracks[0]?.cover,
            list,
            trackCount: list.tracks.length,
            author: '收藏精选',
          }))
        : (q.data ?? [])
  const dailyList = hasDaily ? daily.data : undefined
  const slides = dailyList ? [] : cards.slice(0, Math.min(3, cards.length))
  const active = hero % Math.max(1, slides.length)
  const feature = slides[active]
  const grid = !personal && cards.length > 6 ? cards.slice(3) : cards
  const cover = useCover(dailyList?.tracks[0]?.cover ?? feature?.cover)
  const link = (item: Card) =>
    item.list ? ['account-mix', platform, site?.revision, item.id].join(':') : route(item)
  const start = async (item: Card) => {
    if (busy) return
    setBusy(link(item))
    try {
      const list = item.list ?? (await official.playlist(item.platform, item.id))
      if (!list.tracks.length) throw new Error('歌单没有可播放的歌曲')
      if (useSites.getState()[platform]?.revision === site?.revision)
        void play(list.tracks[0], list.tracks)
    } catch (error) {
      notify(error)
    } finally {
      setBusy(undefined)
    }
  }
  const refresh = async () => {
    await restoreProfile(platform, true)
    if (useSites.getState()[platform]?.revision !== site?.revision || checking || disabled) return
    void q.refetch()
    if (hasDaily) void daily.refetch()
  }
  const loading = q.isFetching || daily.isFetching || site?.checking || (checking && !site?.problem)
  const openFeature = () => go(dailyList ? 'daily:' + platform : link(feature))
  return (
    <div className="discovery" {...swipe}>
      <div className="discover-head">
        <h1>发现音乐</h1>
        <div className="discover-tabs" role="group" aria-label="音乐平台">
          {platforms.map((p) => {
            const user = sessions[p]
            const label =
              names[p] + (user?.logged ? ' · 已登录' + (user.nickname ? ' · ' + user.nickname : '') : '')
            return (
              <button
                key={p}
                title={label}
                aria-label={label}
                aria-pressed={platform === p}
                onClick={(e) => {
                  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                  choosePlatform(p)
                }}
              >
                {user?.logged && <PlatformAvatar url={user.avatar} name={user.nickname} />}
                {names[p]}
              </button>
            )
          })}
        </div>
      </div>
      {dailyList || feature ? (
        <section className="spotlight" key={platform + ':' + (dailyList?.id ?? feature.id)}>
          {cover && <div className="spotlight-haze" style={{ backgroundImage: 'url(' + cover + ')' }} />}
          <div className="spotlight-info">
            <div className="spotlight-label">
              <Sparkles />
              {dailyList
                ? '今日专属 · ' + names[platform]
                : personal
                  ? local
                    ? '你的收藏'
                    : '为你精选'
                  : '编辑精选 · ' + names[platform]}
            </div>
            <button className="spotlight-title" onClick={openFeature}>
              {dailyList ? '每日推荐' : feature.title}
            </button>
            <p>
              {dailyList
                ? dailyList.tracks.length + ' 首歌曲 · 根据你的听歌偏好，每日更新'
                : metaText(feature)}
            </p>
            <div className="spotlight-actions">
              <button
                disabled={!!busy}
                onClick={() =>
                  dailyList ? void play(dailyList.tracks[0], dailyList.tracks) : void start(feature)
                }
              >
                {feature && busy === link(feature) ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Play fill="currentColor" />
                )}
                立即播放
              </button>
              <button onClick={openFeature}>
                <ListMusic />
                查看歌单
              </button>
            </div>
          </div>
          <button className="spotlight-jacket" aria-label="打开精选歌单" onClick={openFeature}>
            <span className="spotlight-vinyl" />
            <Art url={dailyList?.tracks[0]?.cover ?? feature?.cover} track={dailyList?.tracks[0]} />
          </button>
          {slides.length > 1 && (
            <div className="spotlight-switch">
              <button
                aria-label="上一张"
                onClick={() => setHero((active + slides.length - 1) % slides.length)}
              >
                <ChevronLeft />
              </button>
              <span>
                {active + 1} / {slides.length}
              </span>
              <button aria-label="下一张" onClick={() => setHero((active + 1) % slides.length)}>
                <ChevronRight />
              </button>
            </div>
          )}
        </section>
      ) : (
        !disabled &&
        loading && (
          <div className="spotlight-placeholder">
            <LoaderCircle className="animate-spin" />
            {checking ? '正在确认账号' : '正在加载推荐'}
          </div>
        )
      )}
      {platform === 'netease' && personal && !disabled && (
        <HeartbeatEntry key={site.revision} revision={site.revision} open={() => go('heartbeat')} />
      )}
      <div className="section-heading">
        <h2>
          {local ? '根据你的收藏生成' : personal ? '为你推荐' : checking ? '推荐歌单' : '精选歌单'}
        </h2>
        <div className="discover-tools">
          {native && !personal && !checking && (
            <button onClick={() => void visit(platform)}>
              <UserRound />
              登录获取专属推荐
            </button>
          )}
          {!disabled && (
            <button disabled={loading} onClick={() => void refresh()}>
              <RefreshCw className={loading ? 'animate-spin' : ''} />
              刷新
            </button>
          )}
        </div>
      </div>
      {disabled ? (
        <div className="discover-note">该平台音源已停用，请在音源管理中开启</div>
      ) : checking ? (
        site?.problem && (
          <div className="discover-note">
            暂时无法确认登录状态
            <button className="sub" onClick={accounts}>
              平台账号
            </button>
          </div>
        )
      ) : (
        <>
          {hasDaily && daily.isError && (
            <div className="discover-note">
              {message(daily.error)}
              <button className="sub" onClick={accounts}>
                检查账号
              </button>
            </div>
          )}
          {grid.length ? (
            <div className="cards">
              {grid.map((item) => (
                <article className="card" key={link(item)}>
                  <button className="w-full text-left" onClick={() => go(link(item))}>
                    <span className="discovery-art">
                      <Art url={item.cover} track={item.list?.tracks[0]} />
                      {!!item.playCount && (
                        <span className="discovery-count">
                          <Headphones />
                          {countText(item.playCount)}
                        </span>
                      )}
                    </span>
                    <strong title={item.title}>{item.title}</strong>
                    <small>{metaText(item)}</small>
                  </button>
                  <button
                    className="quick-play"
                    aria-label={'播放 ' + item.title}
                    disabled={!!busy}
                    onClick={() => void start(item)}
                  >
                    {busy === link(item) ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Play fill="currentColor" />
                    )}
                  </button>
                </article>
              ))}
            </div>
          ) : (
            !q.isPending && (
              <div role="status" className="discover-note">
                {personal
                  ? q.isError
                    ? '暂时无法读取账号推荐，请检查登录状态后刷新。'
                    : '平台暂未提供专属歌单，可在「我的音乐」同步歌单，按收藏生成推荐。'
                  : q.isError
                    ? message(q.error)
                    : '平台暂无推荐歌单'}
                {personal && (
                  <button onClick={() => void visit(platform)} className="sub">
                    打开我的音乐
                  </button>
                )}
              </div>
            )
          )}
        </>
      )}
    </div>
  )
}
