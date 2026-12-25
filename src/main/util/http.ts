import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface FetchOptions {
  userAgent?: string | null
  referrer?: string | null
  timeoutMs?: number
  signal?: AbortSignal
  /**
   * Extra headers, merged over the defaults.
   *
   * A Stalker portal authenticates with a `Cookie` carrying the MAC address
   * and an `Authorization` bearer token, neither of which any other source
   * needs — so they are passed in rather than built into the defaults.
   */
  headers?: Record<string, string>
  /** Defaults to GET. */
  method?: 'GET' | 'POST'
  /** Largest reply to read. Only the tests need another one. */
  maxBytes?: number
  /** Sent as the request body; the caller sets its Content-Type. */
  body?: string
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

export function buildHeaders(options: FetchOptions = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': options.userAgent || DEFAULT_UA,
    Accept: '*/*'
  }
  if (options.referrer) headers['Referer'] = options.referrer
  return { ...headers, ...(options.headers ?? {}) }
}

/**
 * The same timeout, without the throw on a non-2xx.
 *
 * Most callers here want an error for anything but success, which is what
 * `request` gives them. An API that distinguishes its failures in the
 * *response* — a 401 meaning a bad key or a bad login, a 429 carrying how
 * long to wait — needs to read the body and the headers of a failed reply,
 * and `request` has thrown them away by then.
 */
export async function requestRaw(url: string, options: FetchOptions = {}): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000)

  if (options.signal) {
    options.signal.addEventListener('abort', () => controller.abort(), { once: true })
  }

  try {
    return await fetch(url, {
      method: options.method ?? 'GET',
      headers: buildHeaders(options),
      body: options.body,
      signal: controller.signal
    })
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Request timed out: ${redact(url)}`, { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * fetch with a hard timeout. IPTV providers routinely accept a connection and
 * then never respond; without this the sync hangs forever.
 */
export async function request(url: string, options: FetchOptions = {}): Promise<Response> {
  const response = await requestRaw(url, options)
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} for ${redact(url)}`)
  }
  return response
}

/**
 * Puts a deadline on reading a body, not just on getting the headers.
 *
 * The timeout above is cleared the moment `fetch` resolves, which is when the
 * *headers* arrive. A provider that answers 200 and then dribbles — or stops
 * — leaves the read hanging with nothing to interrupt it, and a sync that
 * waits forever is indistinguishable from one that crashed.
 *
 * So anything that consumes a body races it against a clock of its own.
 */
async function withBodyDeadline<T>(url: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Response body stalled: ${redact(url)}`)), ms)
  })

  try {
    return await Promise.race([work, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A deadline on the *gaps*, for a body read in pieces.
 *
 * `withBodyDeadline` suits a body read in one go: one clock for the whole
 * thing. A guide is different — a large XMLTV feed legitimately takes minutes,
 * so a total deadline is either too short for a real feed or too long to catch
 * a dead one. What is never legitimate is a long silence partway through.
 *
 * So the clock is restarted on every chunk, and only a gap trips it. The
 * source is closed on the way out, which matters: abandoning a pending read
 * would leave the socket open with nothing left to notice it.
 *
 * This exists because `loadXmltv` consumes `response.body` itself and so had
 * no deadline of any kind. A provider that answered 200 and then stopped
 * sending left the refresh awaiting a chunk that never came — and because
 * nothing settles, the `finally` that clears the "a refresh is running" flag
 * never ran either, so every later refresh was refused until the application
 * was restarted. One stalled feed disabled the feature.
 */
export async function* withIdleDeadline<T>(
  source: AsyncIterable<T>,
  ms: number,
  label: string
): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]()

  try {
    for (;;) {
      let timer: NodeJS.Timeout | undefined
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Nothing received for ${Math.round(ms / 1000)}s: ${redact(label)}`)),
          ms
        )
      })

      let step: IteratorResult<T>
      try {
        step = await Promise.race([iterator.next(), deadline])
      } finally {
        clearTimeout(timer)
      }

      if (step.done) return
      yield step.value
    }
  } finally {
    /*
     * Started, not awaited.
     *
     * `return()` on an async generator suspended at an `await` does not settle
     * until that await does — and the generator this exists for is suspended
     * on a read that will never complete. Awaiting the cleanup therefore hung
     * on exactly the stall it had just detected, swallowing the error it was
     * about to throw. Found by the test for it, which reported nothing at all
     * and exited zero.
     *
     * Calling it is still worth doing: for a stream it destroys the socket.
     */
    void Promise.resolve(iterator.return?.()).catch(() => undefined)
  }
}

/**
 * The largest reply read into memory. The biggest playlists are around 80 MB;
 * without a limit, a server that never stops sending ends in the application
 * running out of memory rather than in an error.
 */
const MAX_REPLY_BYTES = 256 * 1024 * 1024

async function readText(response: Response, limit = MAX_REPLY_BYTES): Promise<string> {
  const tooLarge = (): Error => new Error(`The reply is larger than ${Math.round(limit / 1048576)} MB and was not read`)
  if (Number(response.headers.get('content-length')) > limit) throw tooLarge()
  if (!response.body) return ''

  const decoder = new TextDecoder()
  const parts: string[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > limit) throw tooLarge()
    parts.push(decoder.decode(chunk, { stream: true }))
  }
  parts.push(decoder.decode())
  return parts.join('')
}

export async function requestJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const response = await request(url, options)
  const text = await withBodyDeadline(url, options.timeoutMs ?? 30_000, readText(response, options.maxBytes))
  try {
    return JSON.parse(text) as T
  } catch {
    // Xtream panels often answer with an HTML error page and a 200 status.
    throw new Error(`Expected JSON but got ${text.slice(0, 120)}`)
  }
}

export async function requestText(url: string, options: FetchOptions = {}): Promise<string> {
  const response = await request(url, options)
  return withBodyDeadline(url, options.timeoutMs ?? 30_000, readText(response, options.maxBytes))
}

export async function downloadTo(url: string, destination: string, options: FetchOptions = {}): Promise<void> {
  const response = await request(url, options)
  if (!response.body) throw new Error('Response has no body')

  // A download is allowed to take far longer than a request, but not forever:
  // a provider that stops sending partway leaves the pipeline waiting with
  // nothing to interrupt it.
  await withBodyDeadline(
    url,
    options.timeoutMs ?? 10 * 60_000,
    pipeline(Readable.fromWeb(response.body as never), createWriteStream(destination))
  )
}

/** Path words that say what an address is for, and nothing about whose it is. */
const PATH_WORDS = new Set(
  ('live movie series timeshift streaming play playlist hls stream streams vod tv iptv c portal server stalker_portal ' +
    'ministra api v1 v2 v3 epg guide xmltv get load repos releases search infos subtitles download login user').split(' ')
)

/** Parameters worth reading in a log. Every other value is hidden. */
const QUERY_WORDS = new Set(
  ('type output action stream stream_id series series_id vod_id category category_id id p per_page page limit season ' +
    'episode genre sortby start end duration extension fav hd language languages jshttprequest cmd_type').split(' ')
)

/** Services of ours, whose addresses identify nobody. */
const PUBLIC_HOSTS = /(?:^|\.)(?:github\.com|themoviedb\.org|opensubtitles\.com)$/i

function maskAddress(scheme: string, rest: string): string {
  const [, authority = '', path = '', query = ''] = /^([^/?#]*)([^?#]*)(.*)$/.exec(rest) ?? []
  const host = authority.replace(/^.*@/, '***:***@')
  if (PUBLIC_HOSTS.test(host.replace(/:\d+$/, ''))) return `${scheme}${host}${path}${maskQuery(query)}`

  const segments = path.split('/')
  const masked = segments.map((segment, i) => {
    if (segment === '' || PATH_WORDS.has(segment.toLowerCase())) return segment
    // The end of the path is the stream or the file, which is what the line is
    // about: a number, or something with an ending.
    const last = i === segments.length - 1
    if (last && /^(?:\d+|[^.]+\.[a-z0-9]{2,5}|[^.]+\.xml\.gz)[.,:;)]*$/i.test(segment)) return segment
    return '***'
  })
  return `${scheme}${host}${masked.join('/')}${maskQuery(query)}`
}

function maskQuery(query: string): string {
  return query.replace(/([?&#])([^=&#]+)=([^&#]*)/g, (whole, mark: string, name: string) =>
    QUERY_WORDS.has(name.toLowerCase()) ? whole : `${mark}${name}=***`
  )
}

/**
 * Makes text safe to put in a log or an error message.
 *
 * The log is what people attach to a bug report, so an address keeps its host
 * and its last part, and everything between that is not a known word goes.
 * It used to be the other way round, a list of shapes known to hold a login,
 * and `http://host/user/password/123` — the shape most M3U lists use — was
 * not on it.
 */
export function redact(text: string): string {
  return (
    text
      .replace(/([a-z][a-z0-9+.-]*:\/\/)([^\s"'<>|\\]+)/gi, (_, scheme: string, rest: string) => maskAddress(scheme, rest))
      // The same without a scheme, as in a cookie or a quoted request line.
      .replace(/\b((?:user(?:name)?|pass(?:word)?|pwd|play_token|token|access_token|auth|auth_token|session|sig|signature|key)=)(?!\*\*\*)[^&\s"']+/gi, '$1***')
      .replace(/\/(live|movie|series|timeshift)\/[^/\s]+\/[^/\s]+\//gi, '/$1/***/***/')
      // On a Stalker portal the MAC address *is* the credential: anyone holding
      // it holds the subscription. Matched anywhere in the line, with whichever
      // separator, because it also turns up in cookies and in quoted requests.
      .replace(/\b(?:[0-9a-f]{2}(?::|-|%3a)){5}[0-9a-f]{2}\b/gi, '**:**:**:**:**:**')
  )
}
