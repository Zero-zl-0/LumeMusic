import { log } from './core/diagnostics'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Play,
  FolderPlus as AddToList,
  Upload,
  Ellipsis,
  PenLine,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  FolderPlus,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react'
import { Downloads } from './components/Downloads'
import { desktop } from './adapters/platform'
import { MobileLayout, useMobileNavigation } from './components/MobileLayout'
import { useHandheld, useHorizontalSwipe } from './components/mobileGestures'
import { AmbientFluidBackground } from './components/AmbientFluidBackground'
import { Sidebar, type Overlay, type Navigation } from './components/Sidebar'
import { SearchResults } from './components/SearchResults'
import { ArtistNavigation } from './components/ArtistLinks'
import { ArtistPage } from './components/ArtistPage'
import { artistKey, type ArtistSelection } from './core/artists'
import { TitleBar } from './components/TitleBar'
import { FloatingPlayerDock } from './components/FloatingPlayerDock'
import { useDesktopLyrics } from './components/CaptionButton'
import { useNowPlaying } from './components/useNowPlaying'
import { PlaylistImportModal } from './components/PlaylistImportModal'
import { SourceManagerModal } from './components/SourceManagerModal'
import { Art, Favorite, Icon, TrackList, Modal } from './components/common'
import {
  bindFrame,
  bindMedia,
  bindPlaybackShortcuts,
  mac,
  native,
} from './adapters/platform'
import { moods, tracks } from './core/studio'
import { keyOf, message, names, platforms, type Platform, type Track } from './core/source-engine/types'
import {
  formatShortcut,
  shortcutActions,
  shortcutFromKeyboard,
  type ShortcutAction,
} from './core/shortcuts'
import {
  addFiles,
  init,
  move,
  notify,
  official,
  play,
  savePlaylist,
  reorderPlaylist,
  seek,
  state,
  stop,
  tick,
  toggle,
  usePlayer,
} from './store'
import { Settings, Accounts, About } from './components/Preferences'
import { UpdatePrompt } from './components/UpdatePrompt'
import { PlayQueue } from './components/PlayQueue'
import { Discover } from './components/Discover'
import { MobileLibrary } from './components/MobileLibrary'
import { useSites } from './accounts'
import { startCloud } from './cloud'
import { accountMixes } from './adapters/personal'
import { dailyPlaylist, heartbeatQuery } from './adapters/daily'
import { checkForUpdate } from './update'
import { Collect, ExportPlaylist } from './components/CollectionDialogs'
import type { Playlist } from './core/playlist/importer'
const Immersive = lazy(() =>
  import('./components/Immersive').then(({ Immersive }) => ({ default: Immersive })),
)
function playbackShortcut(action: ShortcutAction) {
  if (action === 'play') toggle()
  else move(action === 'next' ? 1 : -1)
}
function Home({ go }: Pick<Navigation, 'go'>) {
  const [hero, slide] = useState(0),
    [offset, scroll] = useState(0)
  const index = [0, 7, 8][hero]
  const list = moods[index]
  const featured = [tracks[1], tracks[2], tracks[3], tracks[4], tracks[6], tracks[7]]
  const first = list.tracks[0]
  return (
    <>
      <section className={'hero h' + hero} style={{ backgroundImage: 'url(' + first.cover + ')' }}>
        <div className="hero-copy">
          <div className="eyebrow">
            <Sparkles />
            每日精选
          </div>
          <button className="hero-title" onClick={() => go(list.id)}>
            {list.title}
          </button>
          <p>
            {
              [
                '在温柔的夜色里，听见星光与海浪。',
                '越过薄雾与山脊，听风穿过松林。',
                '跟着阳光的节拍，走过漫长的午后。',
              ][hero]
            }
          </p>
          <div className="hero-actions">
            <button className="start" onClick={() => void play(first, list.tracks)}>
              <Play fill="currentColor" />
              立即播放
            </button>
            <Favorite track={first} />
          </div>
        </div>
        <div className="dots">
          {[0, 1, 2].map((n) => (
            <button
              key={n}
              aria-label={'精选第 ' + (n + 1) + ' 页'}
              className={n === hero ? 'on' : ''}
              onClick={() => slide(n)}
            />
          ))}
        </div>
      </section>
      <div className="section-heading">
        <h2>推荐歌单</h2>
        <div className="arrows">
          <Icon title="上一组" onClick={() => scroll((offset + 6) % 9)}>
            <ChevronLeft />
          </Icon>
          <Icon title="下一组" onClick={() => scroll((offset + 3) % 9)}>
            <ChevronRight />
          </Icon>
        </div>
      </div>
      <div className="cards">
        {Array.from({ length: 6 }, (_, i) => moods[((offset + i) % 9) + 1]).map((p) => (
          <article key={p.id} className="card">
            <button className="w-full text-left" onClick={() => go(p.id)}>
              <Art url={p.tracks[0].cover} track={p.tracks[0]} />
              <strong>{p.title}</strong>
              <small>{p.description}</small>
            </button>
            <button
              aria-label={'播放 ' + p.title}
              className="quick-play"
              onClick={() => void play(p.tracks[0], p.tracks)}
            >
              <Play fill="currentColor" />
            </button>
          </article>
        ))}
      </div>
      <div className="section-heading">
        <h2>精选单曲</h2>
        <button className="plain" onClick={() => void play(featured[0], featured)}>
          <Play fill="currentColor" />
          播放全部
        </button>
      </div>
      <TrackList items={featured} />
    </>
  )
}
function Listing({
  title,
  items,
  cover,
  local = false,
  list,
}: {
  title: string
  items: Track[]
  cover?: string
  local?: boolean
  list?: Playlist
}) {
  const input = useRef<HTMLInputElement>(null)
  const [panel, set] = useState<'export' | 'collect' | 'edit' | 'more'>()
  const handheld = useHandheld()
  const editable = list?.id.startsWith('mix:')
  const owned = usePlayer((s) => !!list && s.playlists.includes(list))
  const close = () => set(undefined)
  return (
    <>
      <div className="list-title">
        {cover && <Art url={cover} track={items[0]} />}
        <div className="min-w-0">
          <h1 className="truncate">{title}</h1>
          <p>
            {items.length} 首歌曲
            {owned && items.length > 1 && <span className="sort-hint"> · 拖动歌曲排序</span>}
          </p>
          <div className="list-commands flex gap-3 flex-wrap">
            {items.length > 0 && (
              <button className="primary" onClick={() => void play(items[0], items)}>
                <Play fill="currentColor" />
                播放全部
              </button>
            )}
            {handheld && items.length > 0 && !local && (
              <button className="sub" onClick={() => set('collect')}>
                <AddToList />
                收藏到歌单
              </button>
            )}
            {!handheld && !!items.length && (
              <>
                <button className="sub" onClick={() => set('collect')}>
                  <AddToList />
                  全部加入歌单
                </button>
                <button className="sub" onClick={() => set('export')}>
                  <Upload />
                  导出歌单
                </button>
              </>
            )}
            {!handheld && editable && (
              <Icon title="重命名歌单" onClick={() => set('edit')}>
                <PenLine />
              </Icon>
            )}
            {local && (
              <>
                <input
                  hidden
                  type="file"
                  accept="audio/*,.flac,.opus"
                  multiple
                  ref={input}
                  onChange={(e) => {
                    void addFiles(Array.from(e.target.files ?? [])).catch(notify)
                    e.target.value = ''
                  }}
                />
                <button className="sub" onClick={() => input.current?.click()}>
                  <FolderPlus />
                  添加音乐
                </button>
              </>
            )}
            {handheld && (items.length > 0 || editable) && (
              <Icon title="歌单操作" onClick={() => set('more')}>
                <Ellipsis />
              </Icon>
            )}
          </div>
        </div>
      </div>
      {panel === 'more' && (
        <Modal title="歌单操作" close={close}>
          <div className="sheet-actions">
            {editable && (
              <button className="sheet-action" onClick={() => set('edit')}>
                <PenLine />
                重命名歌单
              </button>
            )}
            {items.length > 0 && (
              <>
                <button className="sheet-action" onClick={() => set('collect')}>
                  <AddToList />
                  全部加入歌单
                </button>
                <button className="sheet-action" onClick={() => set('export')}>
                  <Upload />
                  导出歌单
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
      {editable && !items.length ? (
        <p className="hint">
          {handheld
            ? '在歌曲右侧轻点「…」，选择「添加到歌单」。'
            : '在搜索、排行榜或本地音乐中，点击歌曲旁的文件夹加号即可加入。'}
        </p>
      ) : null}
      <TrackList
        items={items}
        reorder={owned && list ? (from, to) => reorderPlaylist(list, from, to) : undefined}
        remove={
          editable && list
            ? (t) => {
                void savePlaylist({
                  ...list,
                  tracks: list.tracks.filter((x) => keyOf(x) !== keyOf(t)),
                }).catch(notify)
              }
            : undefined
        }
      />
      {panel === 'export' && <ExportPlaylist title={title} items={items} close={close} />}
      {panel === 'collect' && <Collect items={items} close={close} />}
      {panel === 'edit' && <Collect edit={list} close={close} />}
    </>
  )
}
function RecommendedPlaylist({ platform, playlistId }: { platform: Platform; playlistId: string }) {
  const q = useQuery({
    queryKey: ['recommend-playlist', platform, playlistId],
    retry: 1,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!native) throw new Error('在线歌单需要在客户端中查看')
      const list = await official.playlist(platform, playlistId)
      if (!list.tracks.length) throw new Error('歌单为空')
      return list
    },
  })
  if (q.isPending)
    return (
      <div className="empty">
        <LoaderCircle className="animate-spin" />
        正在加载歌单
      </div>
    )
  if (q.isError)
    return (
      <div className="empty">
        {message(q.error)}
        <button className="sub" onClick={() => void q.refetch()}>
          重试
        </button>
      </div>
    )
  return <Listing title={q.data.title} items={q.data.tracks} cover={q.data.tracks[0]?.cover} />
}
function Heartbeat({ accounts }: { accounts: () => void }) {
  const site = useSites((s) => s.netease)
  const disabled = usePlayer((s) => s.disabled.includes('netease'))
  const q = useQuery({
    ...heartbeatQuery(site?.revision),
    enabled: !!site?.logged && !disabled,
  })
  if (disabled) return <div className="empty">请在音源管理中开启网易云音乐</div>
  if (q.isPending && site?.logged)
    return (
      <div role="status" className="empty">
        <LoaderCircle className="animate-spin" />
        正在生成心动歌单
      </div>
    )
  if (!site?.logged || !q.data)
    return (
      <div className="empty">
        {site?.logged ? message(q.error) : '登录网易云音乐后即可开启心动模式'}
        {site?.logged && <button className="sub" onClick={() => void q.refetch()}>重试</button>}
        <button className="sub" onClick={accounts}>平台账号</button>
      </div>
    )
  return (
    <>
      <div className="heartbeat-tools">
        <span role="status">
          {q.isRefetchError ? '换一批失败，已保留原歌单' : '网易云音乐 · 根据你的喜欢推荐'}
        </span>
        <button className="sub" disabled={q.isFetching} onClick={() => void q.refetch()}>
          <RefreshCw className={q.isFetching ? 'animate-spin' : ''} />
          换一批
        </button>
      </div>
      <Listing title={q.data.title} items={q.data.tracks} cover={q.data.tracks[0].cover} />
    </>
  )
}
function DailyPlaylist({ platform }: { platform: Platform }) {
  const site = useSites((s) => s[platform])
  const q = useQuery({
    queryKey: ['daily-playlist', platform, site?.revision],
    enabled: !!site?.logged,
    retry: 1,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!native) throw new Error('账号每日推荐需要在客户端中查看')
      const list = await dailyPlaylist(platform)
      if (!list.tracks.length) throw new Error('平台没有返回每日推荐歌曲')
      return list
    },
  })
  if (!site?.logged) return <div className="empty">请登录后查看每日推荐</div>
  if (q.isPending)
    return (
      <div className="empty">
        <LoaderCircle className="animate-spin" />
        正在读取{names[platform]}每日推荐
      </div>
    )
  if (q.isError)
    return (
      <div className="empty">
        {message(q.error)}
        <button className="sub" onClick={() => void q.refetch()}>
          重试
        </button>
      </div>
    )
  return <Listing title={q.data.title} items={q.data.tracks} cover={q.data.tracks[0]?.cover} />
}
let lastChart: Platform = 'netease'
function Charts({ handheld }: { handheld: boolean }) {
  const [platform, set] = useState<Platform>(() => lastChart)
  const choose = (next: Platform) => {
    lastChart = next
    set(next)
  }
  const swipe = useHorizontalSwipe((direction) => {
    const index = platforms.indexOf(platform)
    choose(platforms[(index + direction + platforms.length) % platforms.length])
  })
  const disabled = usePlayer((s) => s.disabled)
  const q = useQuery({
    queryKey: ['charts', platform, disabled],
    retry: platform === 'netease' ? false : 1,
    staleTime: 180000,
    queryFn: async ({ signal }) => {
      if (!native) throw new Error('实时榜单需要在原生客户端中查看')
      if (disabled.includes(platform)) throw new Error('该音源已停用，可在音源管理中开启')
      const items = await official.charts(platform, signal)
      if (!items.length) throw new Error('平台没有返回榜单')
      return items
    },
  })
  return (
    <div className="charts-page" {...swipe}>
      {!handheld && <h1>排行榜</h1>}
      <div className="tabs chart-tabs">
        {platforms.map((p) => (
          <button
            key={p}
            className={platform === p ? 'chosen' : ''}
            onClick={(e) => {
              choose(p)
              e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })
            }}
          >
            {names[p]}
          </button>
        ))}
      </div>
      {q.isPending ? (
        <div className="empty">
          <LoaderCircle className="animate-spin" />
          正在加载
        </div>
      ) : !q.data ? (
        <div className="empty">
          {message(q.error)}
          <button className="sub" onClick={() => void q.refetch()}>
            重试
          </button>
        </div>
      ) : (
        <>
          {q.isRefetchError && (
            <button className="sub" disabled={q.isFetching} onClick={() => void q.refetch()}>
              {q.isFetching ? '正在刷新榜单…' : '刷新失败，当前显示上次榜单。点击重试'}
            </button>
          )}
          <TrackList items={q.data} rank />
        </>
      )}
    </div>
  )
}
function AccountMix({ page }: { page: string }) {
  const [, p, revision, id] = page.split(':')
  const platform = p as Platform
  const site = useSites((s) => s[platform])
  const lists = usePlayer((s) => s.playlists)
  const list =
    site?.logged &&
    String(site.revision) === revision &&
    accountMixes(platform, site.synced, lists).find((item) => item.id === id)
  if (!list) return <div className="empty">账号歌单已更新，请返回发现音乐</div>
  return <Listing title={list.title} items={list.tracks} cover={list.tracks[0]?.cover} />
}
function Page(nav: Navigation) {
  const { page, go } = nav
  const handheld = useHandheld()
  const lists = usePlayer((s) => s.playlists),
    fav = usePlayer((s) => s.favorites),
    history = usePlayer((s) => s.history)
  if (page === 'home')
    return native ? <Discover go={go} accounts={() => nav.modal('accounts')} /> : <Home go={go} />
  if (page === 'downloads') return <Downloads />
  if (page === 'charts') return <Charts handheld={handheld} />
  if (page === 'heartbeat') return <Heartbeat accounts={() => nav.modal('accounts')} />
  if (page.startsWith('account-mix:')) return <AccountMix page={page} />
  if (page.startsWith('rec:')) {
    const [, platform, ...rest] = page.split(':')
    if (platforms.includes(platform as Platform) && rest.length)
      return (
        <RecommendedPlaylist key={page} platform={platform as Platform} playlistId={rest.join(':')} />
      )
  }
  if (page.startsWith('daily:')) {
    const platform = page.slice('daily:'.length)
    if (platforms.includes(platform as Platform))
      return <DailyPlaylist key={page} platform={platform as Platform} />
  }
  if (page === 'search') return null
  if (page.startsWith('search:'))
    return <SearchResults key={page} term={page.slice(7)} manage={() => nav.modal('sources')} />
  if (page === 'library')
    return handheld ? (
      <MobileLibrary go={go} modal={nav.modal} />
    ) : (
      <div className="library">
        <h1>我的音乐</h1>
        <button className="nav" onClick={() => nav.modal('create')}>
          新建歌单
        </button>
        {native && (
          <button className="nav" onClick={() => nav.modal('accounts')}>
            平台账号
          </button>
        )}
        {[
          ['history', '最近播放'],
          ...(native ? [['downloads', '下载管理']] : []),
          ['local', '本地音乐'],
          ...lists
            .filter((p) => p.id !== 'local')
            .concat(moods)
            .map((p) => [p.id, p.title]),
        ].map(([p, t]) => (
          <button className="nav" key={p} onClick={() => go(p)}>
            {t}
            <ChevronRight />
          </button>
        ))}
        <button className="nav" onClick={() => nav.modal('settings')}>
          设置
        </button>
      </div>
    )
  if (page === 'favorites') return <Listing title="我喜欢的" items={fav} />
  if (page === 'history') return <Listing title="最近播放" items={history} />
  const p = [...lists, ...moods].find((p) => p.id === page)
  if (!p && page !== 'local') return <div className="empty">歌单已移除</div>
  return (
    <Listing
      title={p?.title ?? '本地音乐'}
      items={p?.tracks ?? []}
      cover={p?.tracks[0]?.cover}
      local={page === 'local'}
      list={p}
      key={page}
    />
  )
}
function App() {
  useDesktopLyrics()
  const [pages, setPages] = useState(['home']),
    [index, jump] = useState(0),
    [overlay, modal] = useState<Overlay>(null)
  const handheld = useHandheld()
  const router = useMobileNavigation()
  const page = pages[index],
    content = useRef<HTMLElement>(null)
  const go = (p: string) => {
    if (p !== page) {
      setPages([...pages.slice(0, index + 1), p])
      jump(index + 1)
    }
  }
  const nav = handheld ? { go: router.go, page: router.page, modal } : { go, page, modal }
  const [artistPages, setArtistPages] = useState<Record<string, ArtistSelection>>({})
  const openArtist = (selection: ArtistSelection) => {
    const { artist, track } = selection
    const route = 'artist:' + track.platform + ':' + artistKey(artist)
    setArtistPages((prev) => ({ ...prev, [route]: selection }))
    modal(null)
    nav.go(route)
  }
  const motion = usePlayer((s) => s.motion)
  useNowPlaying()
  const light = usePlayer((s) => s.light),
    notice = usePlayer((s) => s.notice),
    shortcuts = usePlayer((s) => s.shortcuts)
  useEffect(() => {
    if (!handheld) return
    document.documentElement.style.colorScheme = light ? 'light' : 'dark'
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', light ? '#f4f4fa' : '#13131f')
    return () => {
      document.documentElement.style.removeProperty('color-scheme')
    }
  }, [handheld, light])
  useEffect(() => {
    content.current?.scrollTo(0, 0)
  }, [page])
  useEffect(() => {
    if (!native) return
    const id = setTimeout(() => void checkForUpdate(), 2500)
    return () => clearTimeout(id)
  }, [])
  useEffect(() => {
    void init().then(startCloud)
    const id = setInterval(tick, 100)
    const frame = bindFrame(() => state().closeToTray).catch((error) => {
      log('warn','app','窗口事件绑定失败',{},error)
      return () => {}
    })
    const media = bindMedia({
      play: () => {
        if (!state().playing && !state().loading) toggle()
      },
      pause: stop,
      seek,
      next: () => move(1),
      previous: () => move(-1),
      toggle,
    })
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) modal(null)
      if (
        e.code === 'Space' &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.metaKey &&
        !(e.target instanceof HTMLElement && e.target.closest('input,textarea,select,button,dialog'))
      ) {
        e.preventDefault()
        toggle()
      }
      if (
        !desktop &&
        !e.repeat &&
        !e.isComposing &&
        !(e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]'))
      ) {
        const captured = shortcutFromKeyboard(e)
        if ('shortcut' in captured) {
          const action = shortcutActions.find((name) => state().shortcuts[name] === captured.shortcut)
          if (action) {
            e.preventDefault()
            playbackShortcut(action)
          }
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      void frame.then((fn) => fn())
      void media.then((fn) => fn())
      clearInterval(id)
      window.removeEventListener('keydown', key)
    }
  }, [])
  useEffect(() => {
    if (!desktop) return
    let active = true
    void bindPlaybackShortcuts(shortcuts, {
      toggle,
      next: () => move(1),
      previous: () => move(-1),
    })
      .then((failures) => {
        if (!active || !failures.length) return
        notify(
          failures
            .map(
              (failure) =>
                '快捷键 ' + formatShortcut(failure.shortcut, mac) + ' 注册失败：' + failure.error,
            )
            .join('；'),
        )
      })
      .catch((error) => {
        if (active) notify('快捷键注册失败 · ' + message(error))
      })
    return () => {
      active = false
    }
  }, [shortcuts])
  const close = () => modal(null)
  const selection = nav.page.startsWith('artist:') && artistPages[nav.page]
  const currentPage = selection ? (
    <ArtistPage key={nav.page} selection={selection} manage={() => modal('sources')} />
  ) : (
    <Page {...nav} />
  )
  const shell = (
    <div
      className={
        'shell ' +
        (handheld ? 'handheld ' : '') +
        (light ? 'light' : 'dark') +
        (motion ? '' : ' static-motion')
      }
    >
      <AmbientFluidBackground />
      {handheld ? (
        <MobileLayout router={router} overlay={overlay} modal={modal}>
          {currentPage}
        </MobileLayout>
      ) : (
        <>
          <Sidebar
            {...nav}
            onDeleted={(id) => {
              setPages(pages.filter((p) => p !== id))
              jump(pages.slice(0, index + 1).filter((p) => p !== id).length - 1)
            }}
          />
          <div className="main">
            <TitleBar
              {...nav}
              back={index ? () => jump(index - 1) : undefined}
              forward={index < pages.length - 1 ? () => jump(index + 1) : undefined}
            />
            <main ref={content}>{currentPage}</main>
          </div>
          <FloatingPlayerDock modal={modal} />
        </>
      )}
      {overlay === 'lyrics' && (
        <Suspense
          fallback={
            <div className="immersive" role="status">
              <LoaderCircle className="animate-spin m-auto" />
            </div>
          }
        >
          <Immersive close={close} />
        </Suspense>
      )}
      {overlay === 'accounts' && <Accounts close={close} />}
      {overlay === 'create' && <Collect close={close} go={nav.go} />}
      {overlay === 'settings' && (
        <Settings close={close} accounts={() => modal('accounts')} about={() => modal('about')} />
      )}
      {overlay === 'about' && <About close={close} />}
      {overlay === 'sources' && <SourceManagerModal close={close} />}
      {overlay === 'import' && <PlaylistImportModal go={nav.go} close={close} />}
      {overlay === 'queue' && <PlayQueue close={close} />}
      <UpdatePrompt />
      {notice && (
        <div role="status" className="toast glass">
          {notice}
        </div>
      )}
    </div>
  )
  return <ArtistNavigation.Provider value={openArtist}>{shell}</ArtistNavigation.Provider>
}
export default App
