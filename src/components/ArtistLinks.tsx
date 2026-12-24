import { createContext, Fragment, useContext, useState } from 'react'
import { ChevronDown, ChevronRight, MicVocal } from 'lucide-react'
import { artistKey, artistsOf, type ArtistSelection } from '../core/artists'
import type { Artist, Track } from '../core/source-engine/types'

export const ArtistNavigation = createContext<((selection: ArtistSelection) => void) | null>(null)

export function ArtistLinks({ track }: { track: Track }) {
  const open = useContext(ArtistNavigation)
  const artists = artistsOf(track)
  if (!open || !artists.length) return track.artist
  return artists.map((artist, index) => (
    <Fragment key={artistKey(artist)}>
      {index > 0 && ' / '}
      <button
        type="button"
        className="artist-link"
        title={'查看歌手 ' + artist.name}
        onClick={() => open({ track, artist })}
      >
        {artist.name}
      </button>
    </Fragment>
  ))
}

export function ArtistAction({ track, close }: { track: Track; close: () => void }) {
  const open = useContext(ArtistNavigation)
  const [expanded, setExpanded] = useState(false)
  const artists = artistsOf(track)
  if (!open || !artists.length) return null
  const choose = (artist: Artist) => {
    close()
    open({ track, artist })
  }
  const multiple = artists.length > 1
  return (
    <>
      <button
        type="button"
        className="sheet-action"
        aria-expanded={multiple ? expanded : undefined}
        onClick={() => (multiple ? setExpanded(!expanded) : choose(artists[0]))}
      >
        <MicVocal />
        查看歌手
        {multiple &&
          (expanded ? <ChevronDown className="ml-auto" /> : <ChevronRight className="ml-auto" />)}
      </button>
      {expanded && (
        <div className="artist-choices" role="group" aria-label="选择歌手">
          {artists.map((artist) => (
            <button
              type="button"
              key={artistKey(artist)}
              className="sheet-action"
              onClick={() => choose(artist)}
            >
              <span className="truncate">{artist.name}</span>
              <ChevronRight className="ml-auto" />
            </button>
          ))}
        </div>
      )}
    </>
  )
}
