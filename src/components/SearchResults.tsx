import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AudioLines,
  ChevronRight,
  ChevronLeft,
  Library,
  LoaderCircle,
  RefreshCw,
  SlidersHorizontal,
  Play,
  Layers3,
} from 'lucide-react'
import { names, platforms, type Platform, type Track, message } from '../core/source-engine/types'
import {
  catalogs,
  PAGE_SIZE,
  localMatches,
  searchPlatform,
  searchProviders,
  type SearchProvider,
} from '../core/search'
import { tracks } from '../core/studio'
import { official, play, sources, usePlayer } from '../store'
import { native } from '../adapters/platform'
import { TrackList } from './common'

type Catalog = Platform | 'library'
type Tab = Catalog | 'all'
const labels = { all: '全部', ...names, library: '我的曲库' }
const tabs: Tab[] = ['all', ...platforms, 'library']
const mark = { netease: '网', qq: 'Q', kugou: 'K', kuwo: '酷' }
function Label({ type }: { type: Tab }) {
  return (
    <>
      {type === 'all' ? (
        <Layers3 />
      ) : type === 'library' ? (
        <Library />
      ) : (
        <span aria-hidden="true" className={'service-symbol p' + platforms.indexOf(type)}>
          {mark[type]}
        </span>
      )}
      {labels[type]}
    </>
  )
}
function Section({
  kind,
  items,
  compact,
  select,
  page,
  more,
  turn,
}: {
  kind: Catalog
  items: Track[]
  compact: boolean
  select: (v: Tab) => void
  page: number
  more: boolean
  turn: (v: number) => void
}) {
  const shown = compact ? items.slice(0, 3) : items
  const hasMore = more || shown.length < items.length
  if (!shown.length && compact) return <p className="result-message">{labels[kind]}暂无匹配曲目</p>
  return (
    <section className="results-group" aria-label={labels[kind] + '搜索结果'}>
      <div className="group-heading">
        {compact ? (
          <h2>
            <Label type={kind} />
          </h2>
        ) : (
          <span className="total-count">
            第 {page} 页 · {shown.length} 首
          </span>
        )}
        {shown.length > 0 && (
          <button className="plain group-play" onClick={() => void play(shown[0], shown)}>
            <Play fill="currentColor" />
            {compact ? '播放' : '播放本页'}
          </button>
        )}
        {compact && hasMore && (
          <button
            className="plain group-more"
            onClick={() => select(kind)}
            aria-label={'查看更多' + labels[kind] + '歌曲'}
          >
            查看更多
            <ChevronRight />
          </button>
        )}
      </div>
      {shown.length ? (
        <TrackList items={shown} grouped={kind !== 'library'} />
      ) : (
        <div className="empty">本页没有匹配的歌曲</div>
      )}
      {!compact && (page > 1 || more) && (
        <div className="actions pager">
          <button className="sub" disabled={page === 1} onClick={() => turn(page - 1)}>
            <ChevronLeft />
            上一页
          </button>
          <span>{page}</span>
          <button className="sub" disabled={!more} onClick={() => turn(page + 1)}>
            下一页
            <ChevronRight />
          </button>
        </div>
      )}
    </section>
  )
}
function PlatformResults({
  p,
  term,
  page,
  providers,
  compact,
  select,
  turn,
  manage,
}: {
  p: Platform
  term: string
  page: number
  providers: SearchProvider[]
  compact: boolean
  select: (v: Tab) => void
  turn: (v: number) => void
  manage: () => void
}) {
  const enabled = catalogs(providers, p)
  const plugins = usePlayer((s) => s.plugins)
  const query = useQuery({
    queryKey: [
      'catalog',
      term,
      p,
      page,
      enabled.map((s) => [s.meta.id, plugins.find((x) => x.meta.id === s.meta.id)?.hash]),
    ],
    enabled: enabled.length > 0,
    staleTime: 180000,
    retry: 1,
    queryFn: () => searchPlatform(enabled, p, term, page),
  })
  const missing =
    p === 'netease' && enabled.some((s) => s.meta.id === 'netease')
      ? (query.data?.items ?? [])
          .filter((t) => !t.sourceId && (!t.cover || !t.details?.sizes))
          .map((t) => t.id)
      : []
  const details = useQuery({
    queryKey: ['netease-details', missing],
    enabled: native && missing.length > 0,
    queryFn: () => official.neteaseDetails(missing),
    retry: false,
    staleTime: 1800000,
  })
  if (!enabled.length)
    return compact ? null : (
      <div className="result-message">
        {native ? labels[p] + '的搜索音源未启用' : '浏览器预览需启用支持搜索的脚本'}
        <button className="plain" onClick={manage}>
          音源管理
        </button>
      </div>
    )
  if (query.isPending)
    return (
      <div className="result-message">
        <LoaderCircle className="animate-spin" />
        正在搜索{labels[p]}
      </div>
    )
  if (query.isError)
    return (
      <div className="result-message">
        {labels[p]} · {message(query.error)}
        <button className="plain" onClick={() => void query.refetch()}>
          <RefreshCw />
          重试
        </button>
        {page > 1 && (
          <button className="plain" onClick={() => turn(page - 1)}>
            上一页
          </button>
        )}
      </div>
    )
  return (
    <>
      {query.data.failed > 0 && (
        <p className="result-message">
          {labels[p]}有 {query.data.failed} 个搜索接口暂不可用
        </p>
      )}
      <Section
        kind={p}
        compact={compact}
        select={select}
        page={page}
        turn={turn}
        items={query.data.items.map((t) => {
          const extra = !t.sourceId && details.data?.[t.id]
          return extra
            ? {
                ...t,
                cover: t.cover ?? extra.cover,
                details: { ...t.details, sizes: t.details?.sizes ?? extra.sizes },
              }
            : t
        })}
        more={query.data.more}
      />
    </>
  )
}

export function SearchResults({ term, manage }: { term: string; manage: () => void }) {
  const [tab, set] = useState<Tab>('all')
  const [page, setPage] = useState(1)
  const top = useRef<HTMLDivElement>(null)
  const library = usePlayer((s) => s.playlists),
    favorites = usePlayer((s) => s.favorites),
    history = usePlayer((s) => s.history)
  const plugins = usePlayer((s) => s.plugins),
    disabled = usePlayer((s) => s.disabled),
    ready = usePlayer((s) => s.ready)
  const only = usePlayer((s) => s.lxOnly)
  const vipOnly = usePlayer((s) => s.lxVipOnly)
  const providers = useMemo(
    () => searchProviders(sources(), native ? official.plugins : []),
    [disabled, plugins],
  )
  const local = useMemo(
    () => localMatches([...favorites, ...library.flatMap((p) => p.tracks), ...history, ...tracks], term),
    [term, library, favorites, history],
  )
  const compact = tab === 'all'
  const groups = platforms.filter((p) => compact || p === tab)
  const lx = providers.filter((s) => s.meta.protocol === 'lx')
  const matched = lx.filter((s) => groups.some((p) => s.meta.supportedPlatforms.includes(p)))
  const label = !plugins.some((s) => s.meta.protocol === 'lx')
    ? '导入洛雪音源'
    : !lx.length
      ? 'LX 未启用'
      : !matched.length
        ? 'LX 不支持此平台'
        : only
          ? '仅用 LX'
          : vipOnly
            ? 'LX · VIP 优先'
            : 'LX 优先'
  function turn(n: number) {
    setPage(n)
    top.current?.closest('main')?.scrollTo({ top: 0 })
  }
  function select(t: Tab) {
    set(t)
    turn(1)
  }
  return (
    <div ref={top} className="results">
      <div className="results-heading">
        <h1 className="truncate" title={term}>
          {term}
        </h1>
        <span>搜索结果</span>
        {tab !== 'library' && (
          <button
            className={'resolver-entry' + (matched.length ? ' active' : '')}
            title={
              matched.length ? '优先使用 ' + matched.map((s) => s.meta.name).join('、') : '管理播放音源'
            }
            onClick={manage}
          >
            <AudioLines />
            {label}
            <SlidersHorizontal />
          </button>
        )}
      </div>
      <nav className="platform-tabs" aria-label="搜索平台">
        {tabs.map((p) => (
          <button
            key={p}
            aria-pressed={tab === p}
            onClick={(e) => {
              select(p)
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
            }}
          >
            <Label type={p} />
          </button>
        ))}
      </nav>
      {ready && (
        <>
          {groups.map((p) => (
            <PlatformResults
              key={p}
              p={p}
              providers={providers}
              term={term}
              page={page}
              select={select}
              turn={turn}
              compact={compact}
              manage={manage}
            />
          ))}
          {compact && !groups.some((p) => catalogs(providers, p).length > 0) && (
            <div className="result-message">
              {native ? '没有可用的平台搜索音源' : '浏览器预览仅搜索本地曲库和已启用脚本'}
              <button className="plain" onClick={manage}>
                音源管理
              </button>
            </div>
          )}
          {(tab === 'library' || (compact && local.length > 0)) && (
            <Section
              kind="library"
              items={local.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
              more={local.length > page * PAGE_SIZE}
              compact={compact}
              page={page}
              turn={turn}
              select={select}
            />
          )}
        </>
      )}
    </div>
  )
}
