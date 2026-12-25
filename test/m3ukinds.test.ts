import { getDb } from '@main/db'
import { createPlaylist } from '@main/db/repo/playlists'
import { importCatalog } from '@main/db/repo/import'
import * as catalog from '@main/db/repo/catalog'
import * as vodRepo from '@main/db/repo/vod'
import { resolveProviderStream } from '@main/media/resolve'
import { getRules, setRules } from '@main/secure/parental'
import { parseM3u } from '@main/sources/m3u'
import { importPlaylist } from '@main/sources/m3uImport'
import { sortByKind } from '@main/sources/m3uKinds'

/**
 * Films and episodes in an M3U list.
 *
 * Everything used to be stored as a channel, so the lists that matter most here
 * are the ones already in a database: moving their films must not cost anybody
 * a favourite, or open a category that was locked.
 */
let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

const entry = (name: string, group: string, url: string): string =>
  `#EXTINF:-1 tvg-name="${name}" tvg-logo="http://p.invalid/${encodeURIComponent(name)}.png" group-title="${group}",${name}\n${url}\n`

const P = 'http://p.invalid'
const LIST =
  '#EXTM3U\n' +
  entry('Vale News', 'News', `${P}/u/p/1`) +
  entry('Orion Sports', 'Sports', `${P}/live/u/p/2.ts`) +
  entry('Town Station', 'Stations', `${P}/town.mp4`) +
  entry('Other Station', 'Stations', `${P}/other.m3u8`) +
  entry('Retro 2000 (2000)', 'Stations', `${P}/retro.m3u8`) +
  entry('The Harbour (2019)', 'Drama', `${P}/u/p/10.mkv`) +
  entry('Harbour, Part 2 (2021) 4K', 'Drama', `${P}/movie/u/p/11.ts`) +
  entry('Untitled Short', 'Drama', `${P}/u/p/12.mp4`) +
  entry('Harbour Nights S01E02', 'Shows', `${P}/u/p/21.mkv`) +
  entry('Harbour Nights S01E01', 'Shows', `${P}/u/p/20.mkv`) +
  entry('harbour nights S2 E1 - The Storm', 'Shows', `${P}/u/p/22.mkv`) +
  entry('Harbour Nights S01E01', 'Shows dubbed', `${P}/u/p/30.mkv`)

async function main(): Promise<void> {
  console.log('\nSorting')
  const sorted = sortByKind(parseM3u(LIST))
  const names = (part: { channels: { name: string }[] }): string => part.channels.map((c) => c.name).join(' | ')

  check('channels stay channels', names(sorted.live) === 'Vale News | Orion Sports | Town Station | Other Station | Retro 2000 (2000)', names(sorted.live))
  check('films are films', names(sorted.movies) === 'The Harbour (2019) | Harbour, Part 2 (2021) 4K | Untitled Short', names(sorted.movies))
  check('with their year', sorted.movies.channels.map((c) => c.year).join() === '2019,2021,', sorted.movies.channels.map((c) => c.year))
  check('episodes become shows, one per category', names(sorted.series) === 'Harbour Nights | Harbour Nights', names(sorted.series))
  check('spelled either way', sorted.series.channels[0]?.episodes?.length === 3)
  check('an episode keeps its own title', sorted.series.channels[0]?.episodes?.some((e) => e.title === 'The Storm' && e.season === 2) === true)
  check('categories go with what is in them', sorted.live.categories.map((c) => c.name).join() === 'News,Sports,Stations', sorted.live.categories)

  console.log('\nA list stored by an earlier version')
  getDb()
  const { id } = createPlaylist({ name: 'List', kind: 'm3u', url: `${P}/list.m3u` })
  // Enough episodes that losing them looks like a provider having a bad day,
  // which is when the clean-up refuses to delete anything.
  const long =
    LIST + Array.from({ length: 400 }, (_, i) => entry(`Long Show S01E${i + 1}`, 'Shows', `${P}/u/p/long${i}.mkv`)).join('')
  const old = parseM3u(long)
  importCatalog(id, 'live', old.categories, old.channels)

  const all = catalog.queryChannels({ playlistId: id, kind: 'live', limit: 1000 })
  check('it held everything as channels', all.length === 412, all.length)
  const film = all.find((c) => c.name === 'The Harbour (2019)')!
  catalog.toggleFavorite(film.id)
  const drama = catalog.listCategories(id, 'live').find((c) => c.name === 'Drama')!
  setRules({ ...getRules(), lockedCategoryIds: [drama.id] })

  const counts = importPlaylist(id, sortByKind(parseM3u(long)))
  check('the counts say what is there', counts.live.channels === 5 && counts.movies === 3 && counts.series === 3, counts)

  const now = (kind: 'live' | 'movie' | 'series'): string[] =>
    catalog.queryChannels({ playlistId: id, kind, limit: 1000 }).map((c) => c.name)
  check('live holds only channels', now('live').length === 5, now('live').length)
  check('movies hold the films', now('movie').length === 3, now('movie'))
  check('series hold the shows', now('series').length === 3, now('series'))

  const moved = catalog.getChannel(film.id)
  check('the favourite is still there, on the film', moved?.favorite === true && moved.kind === 'movie', moved)

  const films = catalog.listCategories(id, 'movie').find((c) => c.name === 'Drama')!
  check('a locked category stays locked', getRules().lockedCategoryIds.includes(films.id), getRules())
  setRules({ ...getRules(), lockedCategoryIds: [] })
  importPlaylist(id, sortByKind(parseM3u(long)))
  check('and once unlocked, a sync does not lock it again', getRules().lockedCategoryIds.length === 0, getRules())

  console.log('\nPlaying an episode')
  const show = catalog.queryChannels({ playlistId: id, kind: 'series', limit: 10 }).find((c) => c.name === 'Harbour Nights' && vodRepo.listEpisodes(c.id).length === 3)!
  const seasons = vodRepo.listSeasons(show.id)
  check('seasons and episodes are in order', seasons.map((s) => s.episodes.map((e) => `${s.season}.${e.episode}`).join()).join() === '1.1,1.2,2.1', seasons)
  const first = seasons[0]!.episodes[0]!
  const stream = await resolveProviderStream({ type: 'episode', id: first.id })
  check('plays from its own address', stream.url === `${P}/u/p/20.mkv` && !stream.isLive, stream)
  check('which the interface is not given', !JSON.stringify(first).includes('/u/p/'), first)
  check('the next one follows', vodRepo.nextEpisode(first.id)?.episode === 2)

  vodRepo.saveProgress({ itemType: 'episode', itemId: first.id, channelId: show.id, positionSecs: 300, durationSecs: 3000 })
  importPlaylist(id, sortByKind(parseM3u(long.replace(/#EXTINF[^\n]*Harbour Nights S01E02[^\n]*\n[^\n]*\n/, ''))))
  check('the position survives a sync', vodRepo.getResumePosition('episode', first.id) === 300)
  check('an episode the provider dropped is gone', vodRepo.listEpisodes(show.id).length === 2, vodRepo.listEpisodes(show.id).length)
}

void main().then(
  () => {
    console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
    process.exit(failures === 0 ? 0 : 1)
  },
  (error) => {
    console.error('\nTest run threw:', error)
    process.exit(1)
  }
)
