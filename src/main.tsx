import { createRoot } from 'react-dom/client'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { captionView } from './adapters/captions'
import { ios, native } from './adapters/platform'
import { startLogging } from './adapters/diagnostics'
import { log } from './core/diagnostics'
import { platforms } from './core/source-engine/types'
import { DesktopLyrics } from './components/DesktopLyrics'
import './styles.css'
import './layers.css'
import './library.css'

import './search.css'
import './downloads.css'
import './immersive.css'
import './queue.css'
import './shortcuts.css'
import './discover.css'
import './motion.css'
import './mobile-shell.css'
import './mobile.css'
import './mobile-sheets.css'
import './mobile-player.css'
import './artist.css'
import './logs.css'

const queryFailures = new Map<string, string>([
  ['song-comments', '评论加载失败'],
  ['catalog', '搜索请求失败'],
  ['artist-songs', '歌手作品加载失败'],
  ['recommend', '推荐歌单加载失败'],
  ['recommend-playlist', '推荐歌单详情加载失败'],
  ['daily-playlist', '每日推荐加载失败'],
  ['heartbeat', '心动模式加载失败'],
  ['charts', '排行榜加载失败'],
  ['playlist', '歌单分页请求失败'],
])

if (ios) document.documentElement.classList.add('ios')

const root = createRoot(document.getElementById('root')!)
if (captionView) {
  root.render(<DesktopLyrics />)
} else {
  startLogging(native)
  // Keep audio, the local library and platform sessions out of the overlay WebView.
  void import('./App')
    .then(({ default: App }) => {
      const client = new QueryClient({
        defaultOptions: { queries: { refetchOnWindowFocus: false } },
        queryCache: new QueryCache({
          onError: (error, query) => {
            const kind = query.queryKey[0]
            if (kind === 'cover' || kind === 'track-cover') return
            const action = queryFailures.get(typeof kind === 'string' ? kind : '') ?? '在线数据加载失败'
            const platform =
              kind === 'charts' ? platforms.find((p) => p === query.queryKey[1]) : undefined
            log('warn', 'network', action, { platform }, error)
          },
        }),
      })
      root.render(
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>,
      )
    })
    .catch((error) => {
      log('error', 'app', '播放器初始化失败', {}, error)
      console.error(error)
      root.render(<button onClick={() => location.reload()}>播放器加载失败，点击重新加载</button>)
    })
}
