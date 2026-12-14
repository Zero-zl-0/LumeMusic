import { existsSync } from 'node:fs'
import { resolve, delimiter } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Use a local MSVC toolchain on the Windows development machine if present.
// Clean checkouts use the developer's regular Rust installation.
const cwd = fileURLToPath(new URL('../', import.meta.url))
const path = (...parts) => resolve(cwd, ...parts)
const env = { ...process.env }
const toolchain = path('.tools', 'toolchain', 'toolchains', 'stable-x86_64-pc-windows-msvc', 'bin')
if (process.platform === 'win32' && existsSync(path(toolchain, 'rustc.exe')) && !env.RUSTUP_HOME) {
  env.RUSTUP_HOME = path('.tools', 'toolchain')
  env.CARGO_HOME = path('.tools', 'cn')
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'Path'
  env[pathKey] = [toolchain, path('.tools', 'cargo', 'bin'), env[pathKey]].join(delimiter)
}
const proc = spawn(
  process.execPath,
  [path('node_modules', '@tauri-apps', 'cli', 'tauri.js'), ...process.argv.slice(2)],
  { env, cwd, stdio: 'inherit' },
)
proc.on('error', (err) => {
  console.error(err.message)
  process.exitCode = 1
})
proc.on('exit', (code) => {
  process.exitCode = code ?? 1
})
