import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
}
// Bundle only the installed version's notes for older GitHub releases that
// shipped with generic installation instructions.
const releaseNotes = readFileSync(new URL('./README.md', import.meta.url), 'utf8')
  .split(/^##[ \t]+/m)
  .slice(1)
  .find((section) => section.split(/\s+/, 1)[0] === version)
  ?.split('\n')
  .slice(1)
  .join('\n')
  .trim()
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_RELEASE_NOTES__: JSON.stringify(releaseNotes ?? ''),
  },
  server: {
    port: 1420,
    strictPort: true,
    host: process.env.TAURI_DEV_HOST || '127.0.0.1',
    watch: { ignored: ['**/src-tauri/**', '**/.tools/**'] },
  },
  worker: { format: 'es' },
  build: { target: 'es2022' },
  clearScreen: false,
})
