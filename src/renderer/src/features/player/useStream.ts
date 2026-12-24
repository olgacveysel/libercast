import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AlternateChoice,
  ExternalSubtitle,
  MediaTracks,
  PlayerFailure,
  StreamSource,
  SwitchedSource,
  VideoInfo
} from '@shared/types'
import { invoke, messageOf } from '@renderer/lib/api'
import { parseCueBlocks, streamSubtitles } from './subtitles'
import { createStallWatch } from './stall'
import { disableOthers, ensureShowing } from './textTracks'

export interface StreamState {
  /**
   * `choosing` is not an error state. Nothing is playing, but something
   * probably could — the main process found names close enough to be worth
   * offering and not close enough to play unasked.
   */
  status: 'idle' | 'loading' | 'playing' | 'error' | 'choosing'
  error: string | null
  /** What ffmpeg is doing: "direct copy", "audio ac3 → aac", and so on. */
  pipeline: string | null
  durationSecs: number | null
  attempt: number
  tracks: MediaTracks
  video: VideoInfo | null
  audioTrack: number | null
  subtitleTrack: number | null
  subtitlesBurnedIn: boolean
  /**
   * True when the element's clock reads as a position in the source.
   *
   * Seeking with a stream copy lands on a keyframe at or before the requested
   * point, so the stream begins slightly early. On an absolute timeline that
   * is visible and correct rather than hidden behind arithmetic.
   */
  absoluteTimeline: boolean
  /**
   * Set when a subtitle track was selected but produced nothing.
   *
   * Subtitles failing quietly is how this went unnoticed through several
   * releases: the menu showed tracks, one could be picked, and the screen
   * stayed blank with no error anywhere. Silence is not an acceptable outcome
   * for a control the user just operated.
   */
  subtitleProblem: string | null
  /**
   * Set when this picture is coming from a different provider than the one
   * asked for. The switch itself is silent; this is how it gets reported
   * afterwards.
   */
  switched: SwitchedSource | null
  /**
   * Alternates waiting on an answer. Set with `status: 'choosing'`, cleared
   * the moment one is picked or the question is dismissed.
   */
  choice: AlternateChoice | null
}

const NO_TRACKS: MediaTracks = { audio: [], subtitle: [] }

interface Options {
  source: StreamSource | null
  /** Re-opens the session at this offset. Piped fMP4 cannot seek by itself. */
  seekSecs?: number
  /** Index within the audio tracks. Undefined lets the main process choose. */
  audioTrack?: number
  /** Index within the subtitle tracks, or null for none. */
  subtitleTrack?: number | null
  /** A subtitle file the user opened, shown instead of an embedded track. */
  externalSubtitle?: ExternalSubtitle | null
  /** Seconds added to external cue times, for files that run out of sync. */
  subtitleOffsetSecs?: number
  autoRetry?: boolean
  onOpened?: () => void
}

const MAX_RETRIES = 2

/**
 * How long a stream has to play before its earlier troubles are forgotten.
 *
 * The retries are for one incident. They used to be counted over the whole
 * sitting, so a channel that hiccuped at half past eight and again at ten was
 * treated as a channel that had failed twice in a row, and struck off.
 */
const SETTLED_AFTER_MS = 30_000

/**
 * How often the element's clock is checked.
 *
 * A second is far more often than a stall needs to be caught, and costs
 * nothing: reading `currentTime` is a property access, not work.
 */
const STALL_POLL_MS = 1000

/**
 * Owns a playback session end to end.
 *
 * Every stream is opened in the main process and served over loopback, so the
 * renderer only ever handles a `http://127.0.0.1` URL — the provider URL, which
 * embeds the Xtream password, never reaches this side.
 */
export function useStream({
  source,
  seekSecs = 0,
  audioTrack,
  subtitleTrack,
  externalSubtitle = null,
  subtitleOffsetSecs = 0,
  autoRetry = true,
  onOpened
}: Options): {
  videoRef: React.RefObject<HTMLVideoElement>
  state: StreamState
  reload: () => void
  /** Play an offered alternate: the user has read the name and said yes. */
  approveAlternate: (channelId: number) => void
  /** "Those are not my channel" — remembered, and retried without them. */
  rejectAlternates: (channelIds: readonly number[]) => void
  /** Dismiss the question and show why the original source failed. */
  dismissChoice: () => void
} {
  const videoRef = useRef<HTMLVideoElement>(null)
  const sessionRef = useRef<string | null>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Set by the effect, so a successful open can restart the stall countdown. */
  const resetStall = useRef<(() => void) | null>(null)
  const subtitleAbort = useRef<AbortController | null>(null)

  /**
   * Answers to the "is this your channel?" question, wired by the effect.
   *
   * Approving an alternate has to re-enter the same open attempt — with its
   * list of dead sources and its retry count — so the actions live inside the
   * effect and are reached through a ref rather than rebuilt per render.
   */
  const answer = useRef<{
    approve: (channelId: number) => void
    reject: (channelIds: readonly number[]) => Promise<void>
    dismiss: () => void
  } | null>(null)

  /**
   * What the main process found wrong with this stream before deciding to play
   * it anyway. The element only ever reports "something failed", so without
   * this a provider at its connection limit and a genuinely dead channel look
   * identical to the user.
   */
  const warningRef = useRef<string | null>(null)

  // Stable for the life of this player. The main process uses it to retire the
  // previous session before opening a new one, so a re-render or a fast channel
  // change never leaves two ffmpeg processes on one provider connection.
  const ownerRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  )

  const [state, setState] = useState<StreamState>({
    status: 'idle',
    error: null,
    pipeline: null,
    durationSecs: null,
    attempt: 0,
    tracks: NO_TRACKS,
    video: null,
    audioTrack: null,
    subtitleTrack: null,
    subtitlesBurnedIn: false,
    absoluteTimeline: false,
    switched: null,
    choice: null,
    subtitleProblem: null
  })
  const [nonce, setNonce] = useState(0)

  const reload = useCallback(() => setNonce((n) => n + 1), [])

  const key = source ? `${source.type}:${source.id}` : null

  useEffect(() => {
    const element = videoRef.current
    if (!element || !source) {
      setState({
        status: 'idle',
        error: null,
        pipeline: null,
        durationSecs: null,
        attempt: 0,
        tracks: NO_TRACKS,
        video: null,
        audioTrack: null,
        subtitleTrack: null,
        subtitlesBurnedIn: false,
        absoluteTimeline: false,
        switched: null,
        choice: null,
        subtitleProblem: null
      })
      return
    }

    let cancelled = false
    let attempt = 0

    /**
     * True from the moment a failure is noticed until another stream is in the
     * element.
     *
     * Closing the old session makes the element report an error of its own,
     * about a stream already being replaced. Counting that as a second failure
     * spent both retries on one hiccup.
     */
    let recovering = false
    let openedAt = Date.now()
    /** A live channel has no end, so one arriving means the provider hung up. */
    let endless = false
    let failure: PlayerFailure | undefined

    /**
     * Channels this attempt has already watched fail.
     *
     * A stream that opens cleanly and then stops is a failure the main process
     * never sees — it handed over a working session and moved on. Telling it
     * what died is what makes the retry come back from a different provider
     * instead of walking into the same dead stream again.
     */
    const dead: number[] = []
    let playing: number | null = null

    /**
     * Alternates the user has looked at and said yes to, for this attempt.
     *
     * Kept here rather than in state because a re-open has to carry it and a
     * re-render must not: approval is given for one channel on one occasion,
     * not stored as a preference.
     */
    const allowed: number[] = []

    const closeSession = (): void => {
      if (sessionRef.current) {
        void invoke('stream:close', sessionRef.current)
        sessionRef.current = null
      }
    }

    const open = async (): Promise<void> => {
      setState((prev) => ({ ...prev, status: 'loading', error: null, attempt }))

      try {
        closeSession()
        const result = await invoke('stream:open', {
          source,
          seekSecs,
          audioTrack,
          subtitleTrack,
          owner: ownerRef.current,
          exclude: dead,
          allow: allowed,
          playerError: failure
        })
        failure = undefined
        if (cancelled) {
          if (result.playing) void invoke('stream:close', result.playing.id)
          return
        }

        // Nothing played, and the main process has names worth asking about.
        // Retrying would ask the same question of the same sources, so the
        // retry chain stops here and waits for an answer.
        if (!result.playing) {
          setState((prev) => ({
            ...prev,
            status: 'choosing',
            error: null,
            choice: result.choose,
            attempt
          }))
          return
        }

        const session = result.playing

        sessionRef.current = session.id
        warningRef.current = session.warning
        playing = session.playingChannelId
        element.src = session.url
        openedAt = Date.now()
        endless = source.type === 'channel' && session.durationSecs === null
        recovering = false

        subtitleAbort.current?.abort()
        subtitleAbort.current = externalSubtitle
          ? null
          : attachSubtitles(element, session.subtitlesUrl, (problem) =>
              setState((prev) => ({ ...prev, subtitleProblem: problem }))
            )

        // The element reports an error asynchronously, so success is only
        // confirmed once it actually starts producing frames.
        await element.play().catch(() => undefined)
        // It failed while starting, and another attempt is already on its way.
        if (cancelled || recovering) return

        setState({
          status: 'playing',
          error: null,
          pipeline: session.pipeline,
          durationSecs: session.durationSecs,
          attempt,
          tracks: session.tracks,
          video: session.video,
          audioTrack: session.audioTrack,
          subtitleTrack: session.subtitleTrack,
          subtitlesBurnedIn: session.subtitlesBurnedIn,
          absoluteTimeline: session.absoluteTimeline,
          switched: session.switched,
          choice: null,
          subtitleProblem: null
        })
        // The new stream gets the full grace period: the clock is about to
        // jump to a different place, and that is not movement to judge it by.
        resetStall.current?.()
        onOpened?.()
      } catch (error) {
        if (cancelled) return
        const message = messageOf(error)

        if (autoRetry && attempt < MAX_RETRIES) {
          attempt += 1
          retryTimer.current = setTimeout(() => void open(), 1200 * attempt)
          setState((prev) => ({ ...prev, status: 'loading', attempt }))
          return
        }

        setState((prev) => ({ ...prev, status: 'error', error: message, attempt }))
      }
    }

    /**
     * Playback that was working has stopped — reported by the element, or
     * caught by the stall watch when nothing is reported at all.
     *
     * Reopening is worth doing automatically: a stream ffmpeg could not remux
     * usually comes back fine when the main process returns re-encoding, and a
     * provider that dropped the connection will often hand over another one.
     */
    const recover = (reason: MediaError | null, otherwise = 'the picture stopped moving'): void => {
      if (cancelled || recovering) return

      const afterMs = Date.now() - openedAt
      if (afterMs >= SETTLED_AFTER_MS) attempt = 0
      failure = {
        code: reason?.code ?? null,
        message: reason?.message || (reason ? 'no detail given' : otherwise),
        afterMs
      }
      // Set whether or not there is another attempt to come: after the last
      // one it is what stops the open still in flight from reporting success
      // over the top of the error.
      recovering = true

      if (autoRetry && attempt < MAX_RETRIES) {
        attempt += 1
        // The first retry reopens the same source: a remux failure comes back
        // fine re-encoded, and giving up a working provider for that would be
        // wrong. A second failure is the source itself, so it is struck off
        // and the next attempt comes from somewhere else.
        if (attempt > 1 && playing !== null && !dead.includes(playing)) dead.push(playing)
        retryTimer.current = setTimeout(() => void open(), 900 * attempt)
        setState((prev) => ({ ...prev, status: 'loading', attempt }))
        return
      }

      setState((prev) =>
        prev.status === 'error'
          ? prev
          : {
              ...prev,
              status: 'error',
              error:
                warningRef.current ??
                'The stream stopped unexpectedly. The provider may have dropped the connection, ' +
                  'reached its connection limit, or the channel is offline.'
            }
      )
    }

    /**
     * A provider dropping a live stream reports nothing at all: the socket
     * stays open, ffmpeg keeps running with nothing to read, and the picture
     * freezes on its last frame forever. The element's own clock is the only
     * thing that gives it away, so it is polled.
     *
     * The watch is reset on every successful open, so the grace period starts
     * from the new stream rather than from whenever the last frame arrived.
     */
    answer.current = {
      // Yes, that is my channel. Allowed for this attempt only, and the open
      // is re-entered so it goes through the ordinary path rather than a
      // second one that would have to be kept in step with it.
      approve: (channelId) => {
        if (!allowed.includes(channelId)) allowed.push(channelId)
        setState((prev) => ({ ...prev, status: 'loading', choice: null }))
        void open()
      },
      // No, and stop asking. The pair is remembered, and from then on it is
      // the database that keeps this candidate out: `findAlternates` will not
      // return it again, for this attempt or any future one.
      reject: async (channelIds) => {
        const requested = source.type === 'channel' ? source.id : null
        if (requested === null) return
        await Promise.all(
          channelIds.map((alternateId) =>
            invoke('failover:reject', { channelId: requested, alternateId })
          )
        )
      },
      // Not now. The question goes away and the original failure is what the
      // user is left looking at, which is the truth of the situation.
      dismiss: () => {
        setState((prev) => ({
          ...prev,
          status: 'error',
          choice: null,
          error: prev.choice?.reason ?? prev.error
        }))
      }
    }

    const stall = createStallWatch(Date.now())
    resetStall.current = () => stall.reset(Date.now())

    const poll = setInterval(() => {
      if (cancelled || element.readyState === 0) return

      const stalled = stall.observe({
        currentTime: element.currentTime,
        paused: element.paused,
        ended: element.ended,
        seeking: element.seeking,
        at: Date.now()
      })

      if (stalled) {
        stall.reset(Date.now())
        recover(null)
      }
    }, STALL_POLL_MS)

    const onError = (): void => recover(element.error)
    element.addEventListener('error', onError)
    // The stall watch leaves an ended element alone, rightly for a film. For a
    // channel it meant the last frame stayed up for good.
    const onEnded = (): void => {
      if (endless) recover(null, 'the provider ended the stream')
    }
    element.addEventListener('ended', onEnded)
    void open()

    return () => {
      cancelled = true
      clearInterval(poll)
      resetStall.current = null
      answer.current = null
      if (retryTimer.current) clearTimeout(retryTimer.current)
      subtitleAbort.current?.abort()
      element.removeEventListener('error', onError)
      element.removeEventListener('ended', onEnded)
      element.removeAttribute('src')
      element.load()
      closeSession()
    }
    // `key` rather than `source` keeps a fresh object literal from reopening
    // the stream on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, seekSecs, audioTrack, subtitleTrack, externalSubtitle, nonce, autoRetry])

  // An external file is already in memory, so switching it or nudging its
  // timing only rebuilds the cue list — no reconnect to the provider.
  useEffect(() => {
    const element = videoRef.current
    // No external file means this effect has nothing of its own on screen, and
    // must leave the stream's subtitles alone. It used to disable them here,
    // which ran a moment after they were attached and was why an embedded
    // subtitle track never showed anything.
    if (!element || !externalSubtitle) return

    const track = element.addTextTrack('subtitles', externalSubtitle.label)
    track.mode = 'showing'
    disableOthers(element, track)

    // A subtitle file's times are positions in the film. On an absolute
    // timeline the element counts the same way, so they line up untouched; on a
    // relative one the stream's own start has to come off.
    const origin = state.absoluteTimeline ? 0 : seekSecs

    const { cues } = parseCueBlocks(`${externalSubtitle.vtt}\n\n`)
    for (const cue of cues) {
      const start = cue.startSecs + subtitleOffsetSecs - origin
      const end = cue.endSecs + subtitleOffsetSecs - origin
      // A cue shifted before the start of the stream cannot be represented.
      if (end <= 0) continue
      try {
        track.addCue(new VTTCue(Math.max(0, start), end, cue.text))
      } catch {
        // One malformed cue must not lose the rest of the file.
      }
    }

    return () => {
      track.mode = 'disabled'
    }
  }, [externalSubtitle, subtitleOffsetSecs, seekSecs, state.status, state.absoluteTimeline])

  const approveAlternate = useCallback((channelId: number) => {
    answer.current?.approve(channelId)
  }, [])

  const rejectAlternates = useCallback(
    (channelIds: readonly number[]) => {
      if (channelIds.length === 0) return
      // Awaited, not fired and forgotten: the reload below re-reads the
      // alternates from the database, and a reopen that overtakes the write
      // would be offered the very channel that was just refused.
      void answer.current?.reject(channelIds).then(reload)
    },
    [reload]
  )

  const dismissChoice = useCallback(() => {
    answer.current?.dismiss()
  }, [])

  return { videoRef, state, reload, approveAlternate, rejectAlternates, dismissChoice }
}

/**
 * Subtitle cues are pushed into a TextTrack as they arrive rather than loaded
 * from a `<track src>`, because the WebVTT ffmpeg produces is still growing
 * while the video plays.
 */
/** How long to wait before reattaching after the cue stream drops. */
const SUBTITLE_RECONNECT_MS = 1200

/** Reattach attempts before concluding the track really is producing nothing. */
const SUBTITLE_RECONNECTS = 4

/**
 * Attaches the stream's own subtitle track.
 *
 * No time adjustment is applied, and that is the whole point. ffmpeg is given
 * `-ss <offset>` before the input, so the stream it produces — video and
 * subtitles alike — starts at zero from the seek point, and the element's
 * `currentTime` counts from there too. A cue three seconds into that stream
 * belongs at three seconds.
 *
 * Adding the seek offset here, as this used to, pushed every cue forward by
 * however far into the film the viewer had resumed. At a half-hour resume the
 * subtitles were scheduled half an hour beyond the end of what was playing, so
 * they arrived, parsed, and were never once displayed.
 *
 * A subtitle *file* the user opened is the opposite case — its times are
 * absolute in the source, so that path subtracts the offset. The two must not
 * be confused.
 */
function attachSubtitles(
  element: HTMLVideoElement,
  url: string | null,
  onProblem: (problem: string | null) => void
): AbortController | null {
  if (!url) {
    disableOthers(element, null)
    return null
  }

  const track = element.addTextTrack('subtitles', 'Subtitles')
  track.mode = 'showing'
  disableOthers(element, track)

  // Setting a new src resets tracks to `disabled`, and this runs just before
  // that happens on a reopen — so the mode is re-asserted once the element has
  // the new stream.
  const reassert = (): void => ensureShowing(track)
  element.addEventListener('loadedmetadata', reassert)
  element.addEventListener('loadeddata', reassert)

  const controller = new AbortController()

  /**
   * Cues added so far.
   *
   * The server replays every cue from the beginning to whoever connects, since
   * a client routinely arrives after cues already exist. That makes a
   * reconnect safe but not free: the replayed cues have to be counted past, or
   * every line of dialogue appears twice.
   */
  let added = 0
  let attempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null

  controller.signal.addEventListener('abort', () => {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    element.removeEventListener('loadedmetadata', reassert)
    element.removeEventListener('loadeddata', reassert)
    track.mode = 'disabled'
  })

  const connect = (): void => {
    let seen = 0

    void streamSubtitles({
      url,
      signal: controller.signal,
      // Already in the element's timeline. See the note above.
      offsetSecs: 0,
      onCue: (cue) => {
        // Everything up to `added` is a replay of cues already on the track.
        seen += 1
        if (seen <= added) return

        added = seen
        if (added === 1) onProblem(null)

        try {
          track.addCue(new VTTCue(cue.startSecs, cue.endSecs, cue.text))
        } catch {
          // A malformed cue must not take the stream down with it.
        }
      }
    })
      .then(() => retry(null))
      .catch((error: unknown) => retry(error))
  }

  /**
   * The cue stream ending is not the same as the subtitles being over: the
   * connection can be dropped by a reload, a proxy, or the element reattaching.
   * Giving up on the first end is what left the track permanently blank.
   *
   * Reporting is deliberately tied to the stream *ending* rather than to a
   * timer. A film's first line of dialogue is often minutes in, and a clock
   * that ran out before then accused a perfectly good track of being empty —
   * which is worse than saying nothing, because it sends the viewer hunting
   * through the other tracks for a problem that does not exist. The server
   * closes this stream only once ffmpeg has finished with the whole item, so
   * reaching the end with nothing is real evidence.
   */
  const retry = (error: unknown): void => {
    if (controller.signal.aborted) return

    if (attempt >= SUBTITLE_RECONNECTS) {
      if (added === 0) {
        onProblem(
          error
            ? `Subtitles could not be loaded: ${messageOf(error)}`
            : 'This subtitle track produced no text from beginning to end. It is probably empty — ' +
              'try another track, or open a subtitle file.'
        )
      }
      return
    }

    attempt += 1
    reconnectTimer = setTimeout(connect, SUBTITLE_RECONNECT_MS * attempt)
  }

  connect()

  return controller
}
