import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import './styles.css'
const client = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
)
import './layers.css'
import './library.css'

import './search.css'
import './downloads.css'
import './immersive.css'
import './queue.css'
import './shortcuts.css'
import './discover.css'
