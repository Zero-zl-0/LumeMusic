#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const outputPath = resolve(process.argv[2] || 'guide/latest-release.json')
const repo = process.env.RELEASE_REPO || 'Zero-zl-0/LumeMusic'
const token = process.env.GITHUB_TOKEN
const headers = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'lume-quickstart-guide',
  'X-GitHub-Api-Version': '2022-11-28',
}
if (token) headers.Authorization = `Bearer ${token}`

const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers })
if (!response.ok) {
  console.error(`Failed to read the latest release: HTTP ${response.status} ${response.statusText}`)
  process.exit(1)
}

const release = await response.json()
if (!release || typeof release !== 'object' || release.draft || release.prerelease) {
  console.error('Latest release response is not a published stable release.')
  process.exit(1)
}

const rules = {
  windows: /_x64-setup\.exe$/i,
  android: /\.apk$/i,
  ios: /\.ipa$/i,
}
const assets = {}

for (const [platform, pattern] of Object.entries(rules)) {
  const asset = Array.isArray(release.assets)
    ? release.assets.find((item) => item && typeof item.name === 'string' && pattern.test(item.name))
    : null
  if (!asset) {
    console.log(`Release ${release.tag_name}: ${platform} is not published yet.`)
    continue
  }
  assets[platform] = {
    name: asset.name,
    size: asset.size,
    contentType: asset.content_type,
    url: asset.browser_download_url,
  }
}

if (!Object.keys(assets).length) throw Error('Release has no supported installers')
const manifest = {
  repository: repo,
  tag: release.tag_name,
  version: String(release.tag_name).replace(/^v/i, ''),
  publishedAt: release.published_at,
  releaseUrl: release.html_url,
  assets,
}

await mkdir(dirname(outputPath), { recursive: true })
await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
console.log(`Guide release manifest: ${manifest.tag} -> ${outputPath}`)
