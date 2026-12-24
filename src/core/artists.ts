import { keyOf, type Artist, type Track } from './source-engine/types'

export type ArtistSelection = { artist: Artist; track: Track }

const artistNameKey = (name: string) =>
  name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

export const artistKey = (artist: Artist) =>
  artist.id ? 'id:' + artist.id : 'name:' + artistNameKey(artist.name)

// Prefer explicit platform credits so punctuation in a band's name stays intact.
// Older playlists and local files only have a single display string.
export function artistsOf(track: Track): Artist[] {
  const credits = track.details?.artists
  const artists: Artist[] = credits?.length
    ? credits
    : track.artist
        .replace(/(\p{Script=Han})[&/,]/gu, '$1、')
        .split(/\s+(?:feat\.?|ft\.?|x|&|\/)\s+|[、，;；]|[&/,](?=\p{Script=Han})/iu)
        .map((name) => ({ name: name.trim() }))
  const unique = new Map<string, Artist>()
  for (const artist of artists) {
    if (!artist.name || /^(?:未知歌手|未知艺术家|本地音乐|unknown artist)$/i.test(artist.name)) continue
    const key = artistKey(artist)
    if (!unique.has(key)) unique.set(key, artist)
  }
  return [...unique.values()]
}

export function artistTracks({ artist, track }: ArtistSelection, songs: Track[]) {
  const name = artistNameKey(artist.name)
  const matches = new Map<string, Track>()
  for (const song of songs) {
    if (matches.has(keyOf(song))) continue
    const credited = artistsOf(song).some((other) =>
      song.platform === track.platform && artist.id && other.id
        ? artist.id === other.id
        : artistNameKey(other.name) === name,
    )
    if (credited) matches.set(keyOf(song), song)
  }
  return [...matches.values()]
}
