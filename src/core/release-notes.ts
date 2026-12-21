export interface ReleaseBlock {
  kind: 'heading' | 'paragraph' | 'list'
  lines: string[]
}

// Release text may come from a mirror. Keep display text only. Links and
// images inside the notes never initiate navigation or a network request.
function plainText(value: string) {
  return value
    .replace(/!?\[([^\]\n]*)\]\([^()\n]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+by @[\w-]+ in https:\/\/github\.com\/\S+$/i, '')
    .trim()
}

export function releaseBlocks(body: string): ReleaseBlock[] {
  const blocks: ReleaseBlock[] = []
  let installing = false
  let list: ReleaseBlock | undefined
  const text = body.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n')
  const curated = /^##[ \t]+更新内容[ \t]*$/m.test(text)
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (/^#{1,2}\s+/.test(line)) {
      installing = /^#{1,2}\s+安装说明\s*$/.test(line)
      if (installing && curated) break
    }
    if (!line || installing || /^请在 Assets 中下载对应平台的安装包/.test(line)) continue
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    const bullet = /^[-*+•]\s+(.+)$/.exec(line)
    const content = plainText(heading?.[1] ?? bullet?.[1] ?? line)
    if (!content || /^(?:Full Changelog|完整更新日志)\s*[:：]/i.test(content)) continue
    if (heading && /^(更新内容|更新日志|what['’]s changed)$/i.test(content)) continue
    if (bullet) {
      if (!list) {
        list = { kind: 'list', lines: [] }
        blocks.push(list)
      }
      list.lines.push(content)
    } else {
      list = undefined
      blocks.push({ kind: heading ? 'heading' : 'paragraph', lines: [content] })
    }
  }
  return blocks
}
