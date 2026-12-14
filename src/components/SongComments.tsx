import { useRef, useState, useLayoutEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  MessageCircle,
  RefreshCw,
  ThumbsUp,
} from 'lucide-react'
import { fetchComments, type CommentSort, type SongComment } from '../adapters/comments'
import { desktop, http, native } from '../adapters/platform'
import { openPlatform } from '../adapters/sites'
import { keyOf, names, remote, type SongMeta, type Track } from '../core/source-engine/types'
import { Icon, Modal, useCover } from './common'

function Avatar({ item }: { item: SongComment }) {
  const src = useCover(item.avatar)
  const [failed, setFailed] = useState(false)
  return (
    <span className="comment-avatar" aria-hidden>
      {src && !failed ? (
        <img src={src} alt="" onError={() => setFailed(true)} />
      ) : (
        Array.from(item.user)[0]
      )}
    </span>
  )
}
function CommentList({ song }: { song: SongMeta }) {
  const [sort, setSort] = useState<CommentSort>('hot')
  const [history, setHistory] = useState<{ cursor: string; ids: Set<string> }[]>([])
  const page = history.length + 1,
    cursor = history.at(-1)?.cursor ?? ''
  const [siteError, problem] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const query = useQuery({
    queryKey: ['song-comments', song.platform, song.id, song.details?.songId, sort, page, cursor],
    queryFn: ({ signal }) => fetchComments(http, song, sort, page, signal, cursor),
    retry: 1,
    retryDelay: 600,
    staleTime: 90_000,
    gcTime: 300_000,
  })
  const { data, isPending, isFetching, isError } = query
  // Some platforms repeat featured comments on consecutive pages.
  const previous = history.at(-1)?.ids
  const items = data?.items.filter((item) => !previous?.has(item.id)) ?? []
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [page, sort])
  function change(which: CommentSort) {
    setHistory([])
    setSort(which)
  }
  const site = names[song.platform]
  return (
    <section className="comment-panel" aria-label={site + '歌曲评论'}>
      <div className="comment-head">
        <button aria-pressed={sort === 'hot'} onClick={() => change('hot')}>
          热门
        </button>
        <button aria-pressed={sort === 'latest'} onClick={() => change('latest')}>
          {song.platform === 'kugou' ? '全部' : '最新'}
        </button>
        <span className="comment-source truncate">
          {site}
          {data?.total !== undefined && ' · ' + data.total.toLocaleString('zh-CN') + ' 条'}
        </span>
        <Icon title="刷新评论" disabled={isFetching} onClick={() => void query.refetch()}>
          <RefreshCw className={isFetching ? 'animate-spin' : ''} />
        </Icon>
      </div>
      <div ref={scroll} className="comment-body" aria-busy={isFetching} tabIndex={0}>
        {isPending ? (
          <div className="comments-empty" role="status">
            <LoaderCircle className="animate-spin" />
            正在加载评论
          </div>
        ) : !data ? (
          <div className="comments-empty" role="alert">
            <MessageCircle />
            暂时无法获取{site}的评论
            <div className="flex gap-2">
              <button className="sub" onClick={() => void query.refetch()}>
                重新加载
              </button>
              {desktop && (
                <button
                  className="sub"
                  onClick={() => void openPlatform(song.platform, song.id).catch(() => problem(true))}
                >
                  官方歌曲页
                  <ExternalLink />
                </button>
              )}
            </div>
            {siteError && <small>暂时无法打开官方网页</small>}
          </div>
        ) : !items.length ? (
          <div className="comments-empty">
            <MessageCircle />
            {data.items.length ? '本页没有新的评论' : sort === 'hot' ? '暂无热门评论' : '这一页暂无评论'}
            {sort === 'hot' && (
              <button className="sub" onClick={() => change('latest')}>
                查看其他评论
              </button>
            )}
          </div>
        ) : (
          <>
            {isError && <small role="status">刷新失败，正在显示上次加载的评论</small>}
            {items.map((item) => (
              <article key={item.id} className="song-comment">
                <Avatar item={item} />
                <div className="min-w-0">
                  <div className="comment-name">
                    <strong className="truncate">{item.user}</strong>
                    <span title="获赞数" aria-label={item.likes + ' 个赞'}>
                      <ThumbsUp />
                      {item.likes.toLocaleString('zh-CN')}
                    </span>
                  </div>
                  <p>{item.text}</p>
                  {item.reply && <blockquote>{item.reply}</blockquote>}
                  {item.date && <time dateTime={item.date}>{item.date}</time>}
                </div>
              </article>
            ))}
          </>
        )}
      </div>
      <div className="comment-pages">
        <Icon title="上一页评论" disabled={page <= 1} onClick={() => setHistory(history.slice(0, -1))}>
          <ChevronLeft />
        </Icon>
        <span aria-live="polite">第 {page} 页</span>
        <Icon
          title="下一页评论"
          disabled={!data?.more || page >= 10000}
          onClick={() =>
            data &&
            setHistory([
              ...history,
              { cursor: data.cursor ?? '', ids: new Set(data.items.map((item) => item.id)) },
            ])
          }
        >
          <ChevronRight />
        </Icon>
      </div>
    </section>
  )
}
export function SongComments({ track }: { track: Track }) {
  if (!remote(track) || !native)
    return (
      <div className="comments-empty">
        <MessageCircle />
        {remote(track) ? '请在 Windows 客户端查看评论' : '这首歌没有关联在线曲库'}
        <small>{remote(track) ? names[track.platform] : '在线歌曲可查看所属平台的公开评论'}</small>
      </div>
    )
  return <CommentList key={keyOf(track)} song={track} />
}
export function CommentsDialog({ song, close }: { song: SongMeta; close: () => void }) {
  return (
    <Modal title="歌曲评论" wide close={close}>
      <div className="comment-song truncate">
        <strong>{song.title}</strong> · {song.artist}
      </div>
      <SongComments track={song} />
    </Modal>
  )
}
