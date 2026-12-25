/**
 * A backup made without logins must not contain any, wherever they are kept.
 *
 * Passwords have a place of their own and were left out. An M3U address with
 * the login inside it, a guide address, and a portal's MAC address were not.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { getDb } from '@main/db'
import { adoptPreviousUserData } from '@main/db/relocate'
import { createPlaylist, listPlaylists } from '@main/db/repo/playlists'
import { exportBackup, importBackup, isPublicAddress } from '@main/secure/backup'
import { getPassword, setPassword } from '@main/secure/credentials'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

async function main(): Promise<void> {
  console.log('\nWhich addresses may be written down')
  check('a public list', isPublicAddress('https://lists.example.org/iptv/index.m3u'))
  check('a public guide', isPublicAddress('https://guide.example.org/all.xml.gz'))
  for (const address of [
    'http://p.example/get.php?username=joe&password=s3cr3t&type=m3u',
    'http://joe:s3cr3t@p.example/list.m3u',
    'http://p.example/playlist/joe/s3cr3t/m3u_plus',
    'http://p.example/playlist/joe/s3cr3t/list.m3u',
    'https://sho.rt/abc123',
    'not an address'
  ]) {
    check(`not ${address}`, !isPublicAddress(address))
  }

  getDb()
  const work = mkdtempSync(join(tmpdir(), 'libercast-backup-'))
  const panel = createPlaylist({ name: 'Panel', kind: 'xtream', url: 'http://p.example:8080', username: 'joe' })
  setPassword(panel.id, 's3cr3t')
  createPlaylist({ name: 'List', kind: 'm3u', url: 'http://p.example/get.php?username=ann&password=hunter2', epgUrl: 'http://p.example/xmltv.php?username=ann&password=hunter2' })
  createPlaylist({ name: 'Public', kind: 'm3u', url: 'https://lists.example.org/index.m3u' })
  createPlaylist({ name: 'Portal', kind: 'stalker', url: 'http://portal.example/c/', macAddress: '00:1A:79:12:34:56' })

  console.log('\nWithout logins')
  const plain = join(work, 'plain.json')
  await exportBackup(plain, { includeCredentials: false })
  const text = readFileSync(plain, 'utf8')
  check('no password is in the file', !/s3cr3t|hunter2/.test(text))
  check('nor the MAC address', !text.includes('00:1A:79'))
  check('a public address is kept', text.includes('https://lists.example.org/index.m3u'))

  const restored = await importBackup({ filePath: plain, mode: 'replace' })
  check('restoring names every source that needs its login again', restored.needCredentials.join() === 'Panel,List,Portal', restored.needCredentials)
  check('and still shows which provider it was', listPlaylists().find((p) => p.name === 'List')?.url === 'http://p.example')

  console.log('\nWith logins')
  getDb().prepare('DELETE FROM playlists').run()
  const again = createPlaylist({ name: 'Panel', kind: 'xtream', url: 'http://p.example:8080', username: 'joe' })
  setPassword(again.id, 's3cr3t')
  createPlaylist({ name: 'List', kind: 'm3u', url: 'http://p.example/get.php?username=ann&password=hunter2' })
  const sealed = join(work, 'sealed.json')
  await exportBackup(sealed, { includeCredentials: true, passphrase: 'correct horse' })
  check('the file shows none of them', !/s3cr3t|hunter2|joe/.test(readFileSync(sealed, 'utf8')))
  const whole = await importBackup({ filePath: sealed, passphrase: 'correct horse', mode: 'replace' })
  check('restoring brings everything back', whole.needCredentials.length === 0, whole.needCredentials)
  check('the password included', getPassword(listPlaylists().find((p) => p.name === 'Panel')!.id) === 's3cr3t')
  check('and the address', listPlaylists().find((p) => p.name === 'List')?.url.includes('hunter2') === true)

  console.log('\nThe database from before the rename')
  const folder = app.getPath('userData')
  writeFileSync(join(folder, 'zeroiptv.db'), 'old')
  adoptPreviousUserData()
  check('the unused copy is removed', !existsSync(join(folder, 'zeroiptv.db')))
  check('the one in use is not', existsSync(join(folder, 'libercast.db')))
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
