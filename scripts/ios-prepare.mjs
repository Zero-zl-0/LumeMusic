import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const generated = resolve(root, 'src-tauri/gen/apple')
const sourceDir = resolve(generated, 'Sources')

if (!existsSync(generated) || !existsSync(sourceDir)) {
  console.error('未找到 src-tauri/gen/apple，请先在 macOS 上执行 `npm run tauri -- ios init --ci`。')
  process.exit(1)
}

const appSource = readdirSync(sourceDir)
  .map((name) => resolve(sourceDir, name))
  .find((path) => statSync(path).isDirectory())
if (!appSource) {
  console.error('未找到 iOS Swift 源文件目录。')
  process.exit(1)
}

cpSync(
  resolve(root, 'src-tauri/ios/MobileExtrasPlugin.swift'),
  resolve(appSource, 'MobileExtrasPlugin.swift'),
)

const specPath = resolve(generated, 'project.yml')
let spec = readFileSync(specPath, 'utf8')
if (!spec.includes('path: ../../ios/tauri-api')) {
  spec = `packages:\n  Tauri:\n    path: ../../ios/tauri-api\n\n${spec}`
}
if (!spec.includes('- package: Tauri')) {
  const target = /^  ([^\s:#][^:\n]*_iOS):\s*$/m.exec(spec)
  if (!target) {
    console.error('project.yml 中未找到 iOS 应用 target。')
    process.exit(1)
  }
  const dependencies = spec.indexOf('\n    dependencies:', target.index)
  if (dependencies < 0) {
    console.error('project.yml 中未找到 iOS 应用依赖配置。')
    process.exit(1)
  }
  const lineEnd = spec.indexOf('\n', dependencies + 1)
  spec = `${spec.slice(0, lineEnd + 1)}      - package: Tauri\n${spec.slice(lineEnd + 1)}`
}
writeFileSync(specPath, spec)
console.log('已注入 iOS 原生插件源文件和 Tauri Swift 包，接下来请在 macOS 上执行 xcodegen generate。')
