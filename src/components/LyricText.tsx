import type { CSSProperties } from 'react'
import type { Line } from '../core/source-engine/types'

export function LyricText({ line, position }: { line: Line; position: number }) {
  if (!line.words.length) return <>{line.text}</>
  return (
    <>
      {line.words.map((word, i) => {
        const fraction = Math.min(
          1,
          Math.max(0, (position - word.start) / Math.max(1, word.end - word.start)),
        )
        return (
          <span
            key={i}
            className={'lyric-word' + (fraction > 0 && fraction < 1 ? ' singing' : '')}
            style={{ '--sung': fraction * 100 + '%' } as CSSProperties}
          >
            {word.text}
          </span>
        )
      })}
    </>
  )
}
