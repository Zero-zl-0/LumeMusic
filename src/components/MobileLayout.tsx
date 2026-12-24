import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  AudioLines,
  ChartNoAxesColumn,
  ChevronLeft,
  Compass,
  LibraryBig,
  ListMusic,
  LoaderCircle,
  Pause,
  Play,
  Search,
  Settings,
  SkipForward,
  UserRound,
  X,
} from 'lucide-react'
import { native, ios } from '../adapters/platform'
import { move, prefer, toggle, usePlayer } from '../store'
import { keyOf } from '../core/source-engine/types'
import { matchingHistory, rememberSearch } from '../core/search'
import { Art, Icon, TrackList } from './common'
import { useSwipe } from './mobileGestures'
import type { Navigation, Overlay } from './Sidebar'

const sections = [
  { id: 'home', title: '发现', icon: Compass },
  { id: 'charts', title: '排行榜', icon: ChartNoAxesColumn },
  { id: 'library', title: '音乐库', icon: LibraryBig },
] as const
type Tab = (typeof sections)[number]['id'] | 'search'
type Routes = Record<Tab, string[]>

export function useMobileNavigation() {
  const [tab, select] = useState<Tab>('home')
  const [paths, setPaths] = useState<Routes>({
    home: ['home'],
    charts: ['charts'],
    library: ['library'],
    search: ['search'],
  })
  const path = paths[tab]
  const page = path[path.length - 1]
  const go = (next: string) => {
    if (next === page) return
    if (next === 'search' || next.startsWith('search:')) {
      select('search')
      setPaths((prev) => ({ ...prev, search: next === 'search' ? ['search'] : ['search', next] }))
    } else setPaths((prev) => ({ ...prev, [tab]: [...path, next] }))
  }
  const back =
    path.length > 1 ? () => setPaths((prev) => ({ ...prev, [tab]: path.slice(0, -1) })) : undefined
  const change = (next: Tab) => {
    if (next === 'search') {
      setPaths((prev) => ({
        ...prev,
        search: prev.search.filter((p) => p === 'search' || p.startsWith('search:')),
      }))
    } else if (tab === next) setPaths((prev) => ({ ...prev, [tab]: [tab] }))
    select(next)
  }
  return { tab, page, go, back, change }
}

function MiniProgress() {
  const fraction = usePlayer((s) => (s.duration > 0 ? Math.min(1, s.position / s.duration) : 0))
  return (
    <span aria-hidden className="mini-progress">
      <i style={{ transform: 'scaleX(' + fraction + ')' }} />
    </span>
  )
}

function MiniPlayer({ open }: { open: () => void }) {
  const track = usePlayer((s) => s.current)
  const cover = usePlayer((s) => s.cover)
  const playing = usePlayer((s) => s.playing)
  const busy = usePlayer((s) => s.loading)
  const swipe = useSwipe(move)
  return (
    <section className="mini-player liquid" aria-label="迷你播放器">
      <button
        className="mini-info"
        onClick={open}
        aria-label={'展开播放页，' + track.title + '，' + track.artist}
        {...swipe}
      >
        <Art url={cover || track.cover} track={track} />
        <span key={keyOf(track)} className="mini-copy">
          <strong className="truncate">{track.title}</strong>
          <small className="truncate">{track.artist}</small>
        </span>
      </button>
      <Icon title={busy ? '取消加载' : playing ? '暂停' : '播放'} onClick={toggle}>
        {busy ? (
          <LoaderCircle className="animate-spin" />
        ) : playing ? (
          <Pause fill="currentColor" />
        ) : (
          <Play fill="currentColor" />
        )}
      </Icon>
      <Icon title="下一首" className="mini-next" onClick={() => move(1)}>
        <SkipForward fill="currentColor" />
      </Icon>
      <MiniProgress />
    </section>
  )
}

function MobileSearch({
  nav,
  input,
  children,
}: {
  nav: Navigation
  input: RefObject<HTMLInputElement | null>
  children: ReactNode
}) {
  const term = nav.page.startsWith('search:') ? nav.page.slice(7) : ''
  const [value, set] = useState(term)
  const [confirm, ask] = useState(false)
  const [editing, edit] = useState(false)
  const history = usePlayer((s) => s.searches)
  const record = usePlayer((s) => s.recordSearch)
  const recent = usePlayer((s) => s.history)
  const favorites = usePlayer((s) => s.favorites)
  const rows = matchingHistory(history, value)
  const submit = (raw: string) => {
    const word = raw.trim()
    if (!word) return
    if (record) prefer({ searches: rememberSearch(history, word) })
    set(word)
    input.current?.blur()
    ask(false)
    nav.go('search:' + word)
  }
  useLayoutEffect(() => {
    set(term)
    ask(false)
  }, [term])
  return (
    <>
      <form
        className="phone-query"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          submit(value)
        }}
      >
        <div className="query-input">
          <Search />
          <input
            type="search"
            ref={input}
            onFocus={() => edit(true)}
            onBlur={() => edit(false)}
            value={value}
            onChange={(e) => {
              set(e.target.value)
              ask(false)
            }}
            placeholder="歌曲、歌手或专辑"
            aria-label="搜索歌曲、歌手或专辑"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={100}
          />
          {value && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => {
                set('')
                nav.go('search')
                input.current?.focus()
              }}
            >
              <X />
            </button>
          )}
        </div>
        {editing && (!value.trim() || value === term) ? (
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              input.current?.blur()
              set(term)
            }}
          >
            取消
          </button>
        ) : (
          <button type="submit" disabled={!value.trim()}>
            搜索
          </button>
        )}
      </form>
      {term && term === value ? (
        children
      ) : (
        <div className="search-start">
          {rows.length > 0 && (
            <>
              <div className="section-heading">
                <h2>最近搜索</h2>
                <div>
                  {confirm && <button onClick={() => ask(false)}>取消</button>}
                  <button
                    onClick={() => {
                      if (confirm) prefer({ searches: [] })
                      ask(!confirm)
                    }}
                  >
                    {confirm ? '确认清空' : '清空'}
                  </button>
                </div>
              </div>
              <div className="query-tags">
                {rows.map((word) => (
                  <span key={word}>
                    <button className="truncate" onClick={() => submit(word)}>
                      {word}
                    </button>
                    <button
                      aria-label={'删除记录 ' + word}
                      onClick={() => prefer({ searches: history.filter((x) => x !== word) })}
                    >
                      <X />
                    </button>
                  </span>
                ))}
              </div>
            </>
          )}
          {value.trim() ? (
            <button className="query-suggestion" onClick={() => submit(value)}>
              <Search />
              <span className="truncate">搜索「{value.trim()}」</span>
            </button>
          ) : recent.length || favorites.length ? (
            <>
              <div className="section-heading">
                <h2>{recent.length ? '最近播放' : '我喜欢的'}</h2>
              </div>
              <TrackList items={(recent.length ? recent : favorites).slice(0, 8)} />
            </>
          ) : (
            !rows.length && (
              <div className="search-intro">
                <AudioLines />
                <strong>从一首歌开始</strong>
                <p>输入歌名、歌手或专辑，跨平台查找音乐</p>
              </div>
            )
          )}
        </div>
      )}
    </>
  )
}

type ChromeProps = {
  router: ReturnType<typeof useMobileNavigation>
  overlay: Overlay
  modal: Navigation['modal']
  children: ReactNode
}
export function MobileLayout({ router, overlay, modal, children }: ChromeProps) {
  const { tab, page, back, change } = router
  const [compact, collapse] = useState(false)
  const main = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const anchor = useRef(0)
  const scrolls = useRef(new Map<string, number>())
  const search = page === 'search' || page.startsWith('search:')
  const active = sections.find((t) => t.id === tab)
  const title = page.startsWith('artist:') ? '歌手主页' : active?.title ?? '搜索'
  const root = page === tab || search
  const down = () => {
    const el = main.current
    if (!el) return
    const y = Math.max(0, el.scrollTop)
    scrolls.current.set(page, y)
    if (y < 12 || y < anchor.current - 28) {
      collapse(false)
      anchor.current = y
    } else if (y > anchor.current + 42 && y > 75 && !el.querySelector('.sorting')) {
      collapse(true)
      anchor.current = y
    } else if (compact && y > anchor.current) anchor.current = y
  }
  useLayoutEffect(() => {
    const el = main.current
    if (!el) return
    const saved = scrolls.current.get(page) ?? 0
    el.scrollTop = saved
    anchor.current = el.scrollTop
    collapse(false)
    if (scrolls.current.size > 50) scrolls.current.delete(Array.from(scrolls.current.keys())[0])
  }, [page])
  function select(next: Tab) {
    if (compact && tab === next && next !== 'search') {
      collapse(false)
      return
    }
    if (next === tab) main.current?.scrollTo(0, 0)
    flushSync(() => {
      collapse(false)
      change(next)
    })
    if (next === 'search') {
      input.current?.focus()
      input.current?.select()
    }
  }
  useEffect(() => {
    // WKWebView can resize only the visual viewport for the software keyboard.
    const viewport = window.visualViewport
    if (!viewport) return
    const html = document.documentElement
    const resize = () => {
      const gap = window.innerHeight - viewport.height
      const keyboard = gap > 100 && viewport.scale === 1
      html.style.setProperty('--keyboard-gap', keyboard ? gap + 'px' : '0px')
      html.style.setProperty('--viewport-offset', keyboard ? viewport.offsetTop + 'px' : '0px')
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      html.style.removeProperty('--keyboard-gap')
      html.style.removeProperty('--viewport-offset')
    }
  }, [])
  useEffect(() => {
    const onBack = (event: Event) => {
      const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1)
      if (dialog) dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      else if (overlay) modal(null)
      else if (document.activeElement === input.current && input.current) input.current.blur()
      else if (back) back()
      else if (tab !== 'home') change('home')
      else return
      event.preventDefault()
    }
    window.addEventListener('lume-back', onBack)
    return () => window.removeEventListener('lume-back', onBack)
  }, [tab, back, change, overlay, modal])
  const edge = useRef<{ x: number; y: number } | null>(null)
  return (
    <>
      <div
        className="main phone-main"
        onTouchStart={(e) => {
          const t = e.touches[0]
          edge.current =
            ios &&
            back &&
            t.clientX < 22 &&
            e.touches.length === 1 &&
            !(e.target as Element).closest('dialog,input,.sort-grip')
              ? { x: t.clientX, y: t.clientY }
              : null
        }}
        onTouchEnd={(e) => {
          const t = e.changedTouches[0],
            start = edge.current
          edge.current = null
          if (start && t.clientX - start.x > Math.max(74, Math.abs(t.clientY - start.y) * 2)) back?.()
        }}
      >
        <header className={'phone-bar' + (root ? '' : ' nested')}>
          {back && (
            <Icon title="返回" onClick={back}>
              <ChevronLeft />
            </Icon>
          )}
          {root ? <h1>{title}</h1> : <strong>{title}</strong>}
          <div className="phone-tools">
            {native && tab === 'home' && (
              <Icon title="平台账号" onClick={() => modal('accounts')}>
                <UserRound />
              </Icon>
            )}
            {search && (
              <Icon title="音源管理" onClick={() => modal('sources')}>
                <AudioLines />
              </Icon>
            )}
            <Icon title="播放队列" onClick={() => modal('queue')}>
              <ListMusic />
            </Icon>
            <Icon title="设置" onClick={() => modal('settings')}>
              <Settings />
            </Icon>
          </div>
        </header>
        <main ref={main} className={root ? undefined : 'nested'} onScroll={down}>
          {search ? (
            <MobileSearch input={input} nav={{ ...router, modal }}>
              {children}
            </MobileSearch>
          ) : (
            children
          )}
        </main>
      </div>
      <footer
        className={
          'phone-bottom' + (compact && tab !== 'search' ? ' compact' : '') + (search ? ' searching' : '')
        }
      >
        <MiniPlayer open={() => modal('lyrics')} />
        <nav className="phone-tabs liquid" data-section={tab} aria-label="音乐导航">
          {sections.map(({ id, title, icon: Glyph }) => (
            <button
              key={id}
              onClick={() => select(id)}
              aria-label={tab === id && compact ? '展开导航' : title}
              aria-current={tab === id ? 'page' : undefined}
            >
              <Glyph />
              <span>{title}</span>
            </button>
          ))}
        </nav>
        <button
          className="phone-find liquid"
          onClick={() => select('search')}
          aria-label="搜索"
          aria-current={search ? 'page' : undefined}
        >
          <Search />
        </button>
      </footer>
    </>
  )
}
