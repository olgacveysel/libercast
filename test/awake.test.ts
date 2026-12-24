/** Staying awake for as long as there is a reason to, and not longer. */
import { powerSaveBlocker } from 'electron'
import { getDb } from '@main/db'
import { createPlaylist } from '@main/db/repo/playlists'
import { importCatalog } from '@main/db/repo/import'
import * as catalog from '@main/db/repo/catalog'
import { createRecording, updateRecording } from '@main/db/repo/recordings'
import { scheduler, STAY_UP_FOR_MS } from '@main/media/scheduler'
import { awake } from '@main/util/awake'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

const calls: string[] = []
powerSaveBlocker.start = (type) => {
  calls.push(`start ${type}`)
  return 7
}
powerSaveBlocker.stop = (id) => {
  calls.push(`stop ${id}`)
  return true
}

async function main(): Promise<void> {
  console.log('\nWhile there is work')
  const first = awake.hold('recording one')
  const second = awake.hold('downloading two')
  check('two jobs ask the system once', calls.join() === 'start prevent-app-suspension', calls)
  first()
  first()
  check('one ending, even twice, leaves the other holding', calls.length === 1 && awake.why().length === 1, calls)
  second()
  check('the last one ending lets it sleep', calls.join() === 'start prevent-app-suspension,stop 7', calls)

  console.log('\nBefore a scheduled recording')
  getDb()
  const list = createPlaylist({ name: 'List', kind: 'm3u', url: 'http://list.invalid/a.m3u' })
  importCatalog(list.id, 'live', [], [
    {
      externalId: '1', name: 'Vale News', categoryExternalId: null, number: null, logoUrl: null,
      epgChannelId: null, streamUrl: 'http://p.invalid/1.ts', containerExtension: 'ts', isAdult: false
    }
  ])
  const channel = catalog.queryChannels({ playlistId: list.id, limit: 1 })[0]!
  const plan = (startsIn: number): number =>
    createRecording({
      channelId: channel.id, playlistId: list.id, title: 'A Match', channelName: channel.name,
      startsAt: Date.now() + startsIn, endsAt: Date.now() + startsIn + 3600_000, status: 'scheduled'
    }).id

  const distant = plan(STAY_UP_FOR_MS + 3600_000)
  await scheduler.tick()
  check('one a long way off does not keep the machine up', awake.why().length === 0, awake.why())
  const tonight = plan(6 * 3600_000)
  await scheduler.tick()
  await scheduler.tick()
  check('one coming tonight does, once', awake.why().length === 1, awake.why())
  updateRecording(tonight, { status: 'cancelled' })
  await scheduler.tick()
  check('and cancelling it lets go', awake.why().length === 0, awake.why())
  updateRecording(distant, { status: 'cancelled' })

  console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
  process.exit(failures === 0 ? 0 : 1)
}
void main()
