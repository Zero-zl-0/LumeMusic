import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { captionView } from './adapters/captions'
import { ios } from './adapters/platform'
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

if (ios) document.documentElement.classList.add('ios')

const root = createRoot(document.getElementById('root')!)
if (captionView) {
  root.render(<DesktopLyrics />)
} else {
  // Keep audio, the local library and platform sessions out of the overlay WebView.
  void import('./App')
    .then(({ default: App }) => {
      const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } })
      root.render(
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>,
      )
    })
    .catch((error) => {
      console.error(error)
      root.render(<button onClick={() => location.reload()}>播放器加载失败，点击重新加载</button>)
    })
}
