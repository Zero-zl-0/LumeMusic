import { useMemo, useRef, useState } from 'react'
import { skipToken, useInfiniteQuery } from '@tanstack/react-query'
import { ChevronLeft, Disc3, Heart, LoaderCircle, MicVocal, Play, RefreshCw } from 'lucide-react'
import { native } from '../adapters/platform'
import { artistTracks, type ArtistSelection } from '../core/artists'
import { catalogs, searchPlatform, searchProviders } from '../core/search'
import { tracks } from '../core/studio'
import { keyOf, names, platforms, remote, type Platform, type Track } from '../core/source-engine/types'
import { official, play, sources, usePlayer } from '../store'
import { Art, TrackList } from './common'

type Catalog = Platform | 'library'
type View = 'songs' | 'albums' | 'favorites'
const labels = { ...names, library: '我的曲库' }

function useArtistSongs(selection: ArtistSelection, catalog: Catalog) {
  const { artist, track } = selection
  const lists = usePlayer((s) => s.playlists)
  const history = usePlayer((s) => s.history)
  const queue = usePlayer((s) => s.queue)
  const favorites = usePlayer((s) => s.favorites)
  const plugins = usePlayer((s) => s.plugins)
  const disabled = usePlayer((s) => s.disabled)
  const ready = usePlayer((s) => s.ready)
  const library = useMemo(
    () =>
      artistTracks(selection, [
        ...favorites,
        ...lists.flatMap((p) => p.tracks),
        ...history,
        ...queue,
        ...tracks,
      ]),
    [selection, favorites, lists, history, queue],
  )
  const enabled = useMemo(() => {
    if (catalog === 'library') return []
    return catalogs(searchProviders(sources(), native ? official.plugins : []), catalog)
  }, [catalog, plugins, disabled])
  const query = useInfiniteQuery({
    queryKey: [
      'artist-songs',
      catalog,
      artist.name,
      enabled.map(({ meta }) => [meta.id, plugins.find((p) => p.meta.id === meta.id)?.hash]),
    ],
    enabled: ready && enabled.length > 0,
    initialPageParam: 1,
    queryFn:
      catalog === 'library'
        ? skipToken
        : ({ pageParam }) => searchPlatform(enabled, catalog, artist.name, pageParam),
    getNextPageParam: (last, pages) => {
      if (!last.more) return undefined
      // Some search plugins ignore the page argument and repeat the first page.
      const previous = pages.at(-2)
      if (previous) {
        const keys = new Set(previous.items.map(keyOf))
        if (last.items.every((item) => keys.has(keyOf(item)))) return undefined
      }
      return pages.length + 1
    },
    staleTime: 180000,
    retry: 1,
  })
  const songs = useMemo(() => {
    // Keep the entry song accessible even when the source is offline or the
    // title only appears on a later page of results.
    const seed = catalog === track.platform || (catalog === 'library' && !remote(track)) ? [track] : []
    const online = query.data?.pages.flatMap((page) => page.items) ?? []
    const saved = catalog === 'library' ? library : library.filter((t) => t.platform === catalog)
    return artistTracks(selection, [...seed, ...online, ...saved])
  }, [selection, track, catalog, query.data, library])
  const liked = useMemo(() => {
    const keys = new Set(favorites.map(keyOf))
    return songs.filter((song) => keys.has(keyOf(song)))
  }, [favorites, songs])
  return { songs, liked, query, missing: ready && catalog !== 'library' && !enabled.length }
}

function groupAlbums(songs: Track[]) {
  const albums = new Map<string, Track[]>()
  for (const song of songs) {
    const title = song.album.trim()
    if (!title || title === '未知专辑' || (song.platform === 'local' && title === '本地音乐')) continue
    const group = albums.get(title)
    if (group) group.push(song)
    else albums.set(title, [song])
  }
  return albums
}

export function ArtistPage({ selection, manage }: { selection: ArtistSelection; manage: () => void }) {
  const { artist, track } = selection
  const initial = remote(track) ? track.platform : 'library'
  const [catalog, setCatalog] = useState<Catalog>(initial)
  const [view, setView] = useState<View>('songs')
  const [album, setAlbum] = useState<string>()
  const toolbar = useRef<HTMLDivElement>(null)
  const { songs, liked, query, missing } = useArtistSongs(selection, catalog)
  const albums = useMemo(() => groupAlbums(songs), [songs])
  const selected = album && view === 'albums' ? albums.get(album) : undefined
  const shown = selected ?? (view === 'favorites' ? liked : songs)
  const tabs: [View, string, number][] = [
    ['songs', '歌曲', songs.length],
    ['albums', '专辑', albums.size],
    ['favorites', '我喜欢', liked.length],
  ]
  const choices: Catalog[] = [initial, ...platforms.filter((p) => p !== initial)]
  if (initial !== 'library') choices.push('library')
  const empty = view === 'favorites' ? '这里还没有你喜欢的歌曲' : '当前曲库暂无该歌手的歌曲'
  const partial = query.data?.pages.some((page) => page.failed > 0)
  return (
    <article className="artist-page">
      <header className="artist-hero">
        <Art className="artist-portrait" url={artist.avatar} track={artist.avatar ? undefined : track} />
        <div className="min-w-0">
          <span className="artist-eyebrow">
            <MicVocal />
            歌手主页
          </span>
          <h1 title={artist.name}>{artist.name}</h1>
          <p>
            已加载 {songs.length} 首歌曲 · {albums.size} 张专辑
          </p>
        </div>
      </header>
      <div className="platform-tabs" role="group" aria-label="选择曲库">
        {choices.map((p) => (
          <button
            key={p}
            aria-pressed={catalog === p}
            onClick={(event) => {
              if (p === catalog) return
              event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
              setCatalog(p)
              setView('songs')
              setAlbum(undefined)
            }}
          >
            {labels[p]}
          </button>
        ))}
      </div>
      <div className="artist-toolbar" ref={toolbar}>
        {selected ? (
          <button className="artist-back" onClick={() => setAlbum(undefined)} title="返回专辑列表">
            <ChevronLeft />
            <span className="truncate">{album}</span>
            <small>{selected.length} 首</small>
          </button>
        ) : (
          <div className="artist-views" role="group" aria-label="歌手作品">
            {tabs.map(([id, title, count]) => (
              <button
                key={id}
                aria-pressed={view === id}
                onClick={() => {
                  setView(id)
                  setAlbum(undefined)
                }}
              >
                {title}
                <small>{count}</small>
              </button>
            ))}
          </div>
        )}
        {shown.length > 0 && (view !== 'albums' || selected) && (
          <button className="primary" onClick={() => void play(shown[0], shown)} aria-label="播放全部">
            <Play fill="currentColor" />
            <span>播放全部</span>
          </button>
        )}
      </div>
      {missing && (
        <div className="result-message">
          {labels[catalog]}的搜索音源未启用
          <button className="plain" onClick={manage}>
            音源管理
          </button>
        </div>
      )}
      {view === 'albums' && !selected ? (
        albums.size ? (
          <div className="artist-albums">
            {Array.from(albums, ([title, items]) => (
              <button
                key={title}
                title={title}
                onClick={() => {
                  setAlbum(title)
                  toolbar.current?.scrollIntoView({ block: 'nearest' })
                }}
              >
                <Art track={items.find((song) => song.cover) ?? items[0]} />
                <strong className="truncate">{title}</strong>
                <small>{items.length} 首</small>
              </button>
            ))}
          </div>
        ) : (
          !query.isFetching &&
          !missing &&
          !query.isError && (
            <div className="empty">
              <Disc3 />
              暂无专辑信息
            </div>
          )
        )
      ) : shown.length ? (
        <TrackList items={shown} grouped={catalog !== 'library'} />
      ) : (
        !query.isFetching &&
        !query.isError &&
        !missing && (
          <div className="empty">
            {view === 'favorites' ? <Heart /> : <MicVocal />}
            {empty}
          </div>
        )
      )}
      <div className="artist-more" aria-live="polite">
        {query.isFetching ? (
          <>
            <LoaderCircle className="animate-spin" />
            正在加载作品
          </>
        ) : query.isError ? (
          <>
            加载作品失败
            <button
              className="sub"
              onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}
            >
              <RefreshCw />
              重试
            </button>
          </>
        ) : (
          <>
            {partial && (
              <button className="plain" onClick={() => void query.refetch()}>
                部分音源暂不可用，点击重试
              </button>
            )}
            {query.hasNextPage && (
              <button className="sub" onClick={() => void query.fetchNextPage()}>
                加载更多作品
              </button>
            )}
          </>
        )}
      </div>
    </article>
  )
}
