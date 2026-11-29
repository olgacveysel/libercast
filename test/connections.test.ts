/**
 * The provider connection ledger.
 *
 * It exists to answer one question — "is starting this going to cost the user
 * the picture they are watching?" — and that question is asked at a moment
 * when nothing can be measured and nothing can be retried. So the arithmetic
 * is worth pinning down here rather than finding out from a bug report about
 * a channel that freezes two minutes in.
 *
 * The provider's reported limit is a database read, which these tests do not
 * have, so `limitFor` returns 0 throughout and every case below is the
 * unknown-limit path. The limit-known path is covered by `contentionWarning`,
 * which takes the number rather than looking it up.
 */
import { connections, contentionWarning, type Hold } from '@main/media/connections'

let failures = 0
function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) console.log(`  PASS  ${label}`)
  else {
    failures++
    console.log(`  FAIL  ${label}`, detail ?? '')
  }
}

console.log('\nHolding a provider connection\n')

connections.clear()

const releasePlayback = connections.hold(1, 'playback', 'Vale One')
check('a hold is counted against its own source', connections.heldBy(1).length === 1)
check('and not against another', connections.heldBy(2).length === 0)

const releaseDownload = connections.hold(1, 'download', 'A Film')
check('a second hold on the same source adds to it', connections.heldBy(1).length === 2)

releaseDownload()
check('releasing gives it back', connections.heldBy(1).length === 1)
releaseDownload()
check('releasing twice is harmless', connections.heldBy(1).length === 1)

check('a stream with no source behind it costs nothing', (() => {
  const release = connections.hold(null, 'playback', 'A local recording')
  const counted = connections.heldBy(1).length
  release()
  return counted === 1
})())

console.log('\nWhether one more would be one too many\n')

/*
 * With no number from the provider, the only other evidence that an account is
 * tight is the user's own "spend as few connections as possible" setting —
 * which is what the Settings panel turns on when a panel reports a limit of
 * one. Without it, nothing is assumed: plenty of accounts allow five, and
 * warning those users on every recording would train them to ignore it.
 */
check(
  'on a frugal account, anything already open is contention',
  connections.contention(1, true).over
)
check(
  'on an ordinary account, an unknown limit is not treated as one',
  !connections.contention(1, false).over
)
check(
  'a source with nothing open never contends',
  !connections.contention(2, true).over
)
check(
  'a stream with no source behind it never contends',
  !connections.contention(null, true).over
)

const state = connections.contention(1, true)
check('the holders are reported, so the message can name them', state.holders.length === 1, state)
check('and the description reads as English', connections.describe(1) === 'playback (Vale One)', connections.describe(1))

releasePlayback()
check('everything is given back', connections.heldBy(1).length === 0)

console.log('\nWhat the user is told\n')

function hold(use: Hold['use'], label: string): Hold {
  return { id: `${use}:x`, playlistId: 1, use, label, since: Date.now() }
}

const one = contentionWarning({ limit: 1, inUse: 1, holders: [hold('playback', 'Vale One')], over: true })
check('a limit of one is written as a word, not a digit', one.includes('allows one connection'), one)
check('and names what is using it', one.includes('playback'), one)
check('and says what may happen, not what will', one.includes('may freeze'), one)

const two = contentionWarning({
  limit: 2,
  inUse: 2,
  holders: [hold('playback', 'Vale One'), hold('download', 'A Film')],
  over: true
})
check('a larger limit is given as a number', two.includes('allows 2 connections'), two)
check('two different uses are joined with "and"', two.includes('playback and a download'), two)

const many = contentionWarning({
  limit: 3,
  inUse: 3,
  holders: [hold('download', 'A'), hold('download', 'B'), hold('recording', 'Orion')],
  over: true
})
check('repeated uses are counted rather than listed', many.includes('2 downloads'), many)
check('and pluralised correctly', !many.includes('2 a download'), many)

const unknown = contentionWarning({ limit: 0, inUse: 1, holders: [hold('playback', 'Vale One')], over: true })
check('an unreported limit does not invent a number', !/\d/.test(unknown), unknown)
check('and says the limit is unknown rather than asserting one', unknown.includes('If your provider'), unknown)

/*
 * The count only ever covers this app. The same account playing on a phone in
 * another room is a connection nothing here can see, which is exactly why the
 * sentence has to hedge — a warning that promised a freeze and then did not
 * deliver one would be read as noise within a week.
 */
check('nothing claims certainty', [one, two, many, unknown].every((text) => !text.includes('will freeze')))

connections.clear()
check('clearing empties the ledger', connections.all().length === 0)

console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`)
process.exit(failures === 0 ? 0 : 1)
