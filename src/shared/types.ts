import { DEFAULT_TEMPLATE } from './filename'
/**
 * Normalized domain model.
 *
 * Every source adapter (M3U, Xtream, Stalker) maps its wire format into these
 * shapes, so nothing above the adapter layer needs to know where data came from.
 */

export type SourceKind = 'xtream' | 'm3u' | 'stalker'

export type ContentKind = 'live' | 'movie' | 'series'

/** A configured provider. Secrets are NOT part of this object — see CredentialStore. */
/**
 * A folder in the source list.
 *
 * It groups and nothing else: a folder owns no channels, holds no credentials
 * and is never synced. Deleting one returns its sources to the ungrouped list
 * rather than removing them.
 */
export interface PlaylistFolder {
  id: number
  name: string
  sortOrder: number
  /** Shut in the sidebar. Per folder, so it survives being reordered. */
  collapsed: boolean
  createdAt: number
}

export interface Playlist {
  id: number
  name: string
  kind: SourceKind
  /** Xtream base URL, M3U url, or Stalker portal URL. Empty for local files. */
  url: string
  /** Absolute path when the source is a local .m3u file. */
  filePath: string | null
  /** Xtream username. Password lives in the OS credential store, keyed by playlist id. */
  username: string | null
  /** Stalker MAC address. */
  macAddress: string | null
  /** Optional XMLTV url overriding the provider EPG. */
  epgUrl: string | null
  /** Minutes added to EPG timestamps to correct provider timezone drift. */
  epgOffsetMinutes: number
  /** Some providers reject requests without a specific UA. */
  userAgent: string | null
  referrer: string | null
  enabled: boolean
  sortOrder: number
  /** Folder this source sits in, or null when it is ungrouped. */
  folderId: number | null
  lastSyncedAt: number | null
  createdAt: number
  /**
   * The panel's own timezone, as it reports it, learned on sync.
   *
   * Catch-up URLs carry a start time as wall clock on the server. Using the
   * viewer's clock instead is right only while the two share a timezone, and
   * wrong by a whole hour in a way nothing on screen would explain.
   */
  serverTimezone: string | null
  /**
   * Connections the provider says this account may hold at once, 0 when it did
   * not say. Learned on sync; see `setConnectionLimit`.
   */
  maxConnections: number
}

export interface PlaylistDraft {
  name: string
  kind: SourceKind
  url?: string
  filePath?: string | null
  username?: string | null
  password?: string | null
  macAddress?: string | null
  epgUrl?: string | null
  epgOffsetMinutes?: number
  userAgent?: string | null
  referrer?: string | null
}

export interface Category {
  id: number
  playlistId: number
  /** Identifier as given by the provider — group-title for M3U, category_id for Xtream. */
  externalId: string
  name: string
  kind: ContentKind
  channelCount: number
  sortOrder: number
}

export interface Channel {
  id: number
  playlistId: number
  categoryId: number | null
  kind: ContentKind
  /** stream_id for Xtream; a stable hash of the url for M3U. */
  externalId: string
  name: string
  /** Provider channel number, when advertised via tvg-chno. */
  number: number | null
  logoUrl: string | null
  /** XMLTV channel id used to join against EPG data. */
  epgChannelId: string | null
  /** The source whose guide that id is in, which need not be this one. */
  epgSourceId: number
  streamUrl: string
  /** ts, m3u8, mp4 ... used to pick a player backend hint. */
  containerExtension: string | null
  isAdult: boolean
  /**
   * What the provider said about a film or show in its list response.
   *
   * Null means the provider did not say, which is not a rating of zero or an
   * unknown year — the browser needs to tell those apart, or a panel that
   * sends no ratings shows "0.0" against every title it has.
   */
  rating: number | null
  year: number | null
  hidden: boolean
  addedAt: number
  /**
   * Days of catch-up the provider keeps for this channel, 0 for none.
   *
   * Reported per channel and wildly uneven inside one account — the sports
   * channels often keep a week while everything else keeps nothing — so it is
   * stored rather than assumed.
   */
  catchupDays: number
}

/** A channel joined with its live EPG state, which is what the list UI renders. */
export interface ChannelWithState extends Channel {
  favorite: boolean
  lastWatchedAt: number | null
  now: EpgProgram | null
  next: EpgProgram | null
  /**
   * What the last favourites scan found, if it was recent enough to still mean
   * anything. Null for a channel never scanned, or scanned too long ago —
   * provider lists rot in both directions, and a stale red mark on a channel
   * that works again is worse than no mark, because it stops you trying it.
   */
  health: { ok: boolean; reason: string | null; checkedAt: number } | null
  /**
   * How many of your providers carry this channel.
   *
   * Always 1 in a single-source list. In a merged list, more than 1 means a
   * dead stream has somewhere to fall back to — which is the main reason to
   * show the number at all.
   */
  sources: number
}

export interface EpgProgram {
  id: number
  epgChannelId: string
  title: string
  description: string | null
  category: string | null
  /** Unix ms, already offset-corrected. */
  startsAt: number
  endsAt: number
}

/**
 * A programme the user asked to be told about.
 *
 * It carries its own copy of the title and times rather than pointing at a row
 * in the guide, because the guide table is emptied and rebuilt on every
 * refresh — a reference would make "update the guide" silently mean "delete the
 * reminders".
 */
export interface EpgReminder {
  id: number
  channelId: number
  channelName: string
  title: string
  startsAt: number
  endsAt: number
  /** Minutes before the start to notify. 0 notifies as it begins. */
  leadMinutes: number
  notifiedAt: number | null
}

export interface ReminderRequest {
  channelId: number
  title: string
  startsAt: number
  endsAt: number
  leadMinutes?: number
}

export interface XtreamAccountInfo {
  username: string
  status: string
  /** Unix ms, null when the account never expires. */
  expiresAt: number | null
  isTrial: boolean
  activeConnections: number
  maxConnections: number
  serverUrl: string
  timezone: string | null
}

export interface SyncResult {
  playlistId: number
  categories: number
  liveChannels: number
  movies: number
  series: number
  /** Channels present in the previous sync that the provider no longer returns. */
  removed: number
  durationMs: number
}

/**
 * What an automatic refresh did, so the next person to open Settings can see
 * whether it is working without watching it happen.
 */
export interface AutoRefreshReport {
  at: number
  /** Per source, in the order they were refreshed. */
  sources: {
    playlistId: number
    name: string
    /** Null when the sync failed; `error` says why. */
    added: number | null
    removed: number | null
    error: string | null
  }[]
  /** Programmes downloaded, or null when the guide was not refreshed. */
  programmes: number | null
  epgError: string | null
}

export interface SyncProgress {
  playlistId: number
  phase: 'connecting' | 'categories' | 'live' | 'movies' | 'series' | 'saving' | 'done' | 'error'
  message: string
  /** 0..1, or null when the total is not yet known. */
  progress: number | null
}

/** The result of checking whether one favourite still plays. */
export interface ChannelHealth {
  channelId: number
  name: string
  ok: boolean
  /** The provider's own wording where there is any, for a failure. */
  reason: string | null
  checkedAt: number
}

export interface ChannelQuery {
  /** Omit together with `merge` to span every enabled source. */
  playlistId?: number
  /**
   * Collapse the same channel on different providers into one row.
   *
   * Grouping is by the normalised name stored at import, so "Alto Sports 2 HD"
   * and "ALTO SPORTS 2" are one row while Alto 2 and Alto 4 stay two.
   */
  merge?: boolean
  /** Defaults to 'live'. Movies and series live in the same table. */
  kind?: ContentKind
  categoryId?: number | null
  /** Matches name, case-insensitive, whitespace tolerant. */
  search?: string
  favoritesOnly?: boolean
  includeHidden?: boolean
  /**
   * `added`, `rating` and `year` only mean anything for films and series:
   * they sort on what the provider said in its list response, which live
   * channels do not have.
   */
  sort?: 'name' | 'number' | 'recent' | 'added' | 'rating' | 'year'
  /** Keep only titles the provider rated at least this highly, out of 10. */
  minRating?: number
  /** Keep only titles released in this span, inclusive. */
  yearFrom?: number
  yearTo?: number
  limit?: number
  offset?: number
}

/**
 * How far LiberCast may go to find the same channel somewhere else.
 *
 * This started as a switch, and the switch was wrong. Two providers almost
 * never spell a channel the same way, so the matcher has to accept some
 * difference — and the rule that lets "Alto Sports 2 HD" match "ALTO SPORTS 2"
 * also lets it match "Alto Sports 2 Turkey", which is a different region's
 * feed of a different match. Playing that silently is worse than a black
 * screen, because the user does not know why they are watching the wrong
 * thing.
 *
 * So the question is no longer whether to fail over, but how sure the names
 * have to be before nobody is interrupted:
 *
 * - `off`: never. The source that failed is the one you hear about.
 * - `confident`: only when the identifying words are identical. Silent, and
 *   it will sometimes find nothing where a human would have seen the match.
 * - `ask`: as `confident`, and anything less certain is offered rather than
 *   played. The default, because the alternative to asking is guessing.
 */
export type FailoverMode = 'off' | 'confident' | 'ask'

/**
 * Reads the setting, including the boolean it used to be.
 *
 * Settings are stored as loose JSON merged over the defaults, so an install
 * from before this was a mode still has `true` or `false` in the database and
 * will for as long as that install exists. `true` becomes `ask` rather than a
 * silent-switching mode on purpose: it is the behaviour the old `true` was
 * reaching for, minus the guessing it did by accident.
 */
export function failoverMode(value: unknown): FailoverMode {
  if (value === 'off' || value === 'confident' || value === 'ask') return value
  if (value === false) return 'off'
  return 'ask'
}

export interface AppSettings {
  theme: 'dark' | 'light' | 'system'
  accentColor: string
  hardwareAcceleration: boolean
  /**
   * Navigate with a remote or a D-pad instead of a mouse.
   *
   * Turns on Chromium's spatial navigation, so the arrow keys move focus to
   * whatever is next in that direction rather than scrolling, and makes focus
   * visible enough to follow from across a room. Off by default, because on a
   * desktop it is a worse way to use the application.
   *
   * Like hardware acceleration it is a startup switch, so it takes a restart.
   */
  tvNavigation: boolean
  /** Restore the last watched channel when the app starts. */
  resumeLastChannel: boolean
  volume: number
  muted: boolean
  recordingsPath: string | null
  /**
   * How a recording is named, e.g. `{channel} - {title} ({date} {time})`.
   *
   * Stored as the pattern rather than as a set of switches, because what
   * people want differs: sorting by date needs the date first, while a media
   * library that scrapes filenames wants the title first. The tokens are in
   * `@shared/filename`, which is also what makes the result safe to write.
   */
  recordingTemplate: string
  downloadsPath: string | null
  /** Folder holding ffmpeg/ffprobe, when the bundled binaries do not work. */
  ffmpegPath: string | null
  /**
   * How many downloads run at once. One by default because Xtream accounts
   * commonly allow a single connection, and a second would stop playback.
   */
  maxConcurrentDownloads: number
  /** Shows resolution, frame rate and dropped frames over the picture. */
  showStreamStats: boolean
  /**
   * Spend as few provider connections as possible.
   *
   * Identifying a live stream costs one connection and playing it costs
   * another, back to back. On an account that allows a single connection the
   * second is refused, which looks like a channel that opens only sometimes.
   * With this on, a live channel that has not been identified before is played
   * on assumption instead, and corrected if the assumption turns out wrong.
   *
   * The cost is that the audio and subtitle menus stay empty for a channel
   * until it has been played once, since nothing has enumerated its tracks.
   */
  singleConnection: boolean
  /**
   * Play the same channel from another source when the first one refuses.
   *
   * One provider dying mid-match is the most common thing that goes wrong
   * here, and someone with two sources is usually paying for the same match
   * twice. See `FailoverMode` for why this is not a switch.
   */
  sourceFailover: FailoverMode
  /**
   * Ask GitHub about new versions without being told to.
   *
   * Three states, not two. `null` means nobody has been asked yet, which is
   * what makes the first-run prompt possible without a second setting — and
   * what keeps the installer's promise literally true until someone answers
   * it, because `null` behaves exactly like `false`.
   */
  autoCheckUpdates: boolean | null
  /** When GitHub was last asked, so it is asked at most once a day. */
  lastUpdateCheck: number | null
  /**
   * The newest version the last check found, remembered so a restart does not
   * mean either asking again or forgetting.
   */
  knownUpdateVersion: string | null
  knownUpdateUrl: string | null
  /** A version the user has waved away; the next one is announced again. */
  dismissedUpdate: string | null
  /**
   * How the picture is fitted to the window. Providers frequently send content
   * pillarboxed, letterboxed, or with the wrong sample aspect ratio, and no
   * single choice is right for all of them — so it is a setting, and it sticks.
   */
  videoFit: VideoFit
  /** Extra magnification on top of the fit, 1 to 1.6. Crops burnt-in bars. */
  videoZoom: number
  /**
   * Hours between automatic source refreshes. 0 turns it off.
   *
   * Off by default: a refresh talks to the provider, and on an account with a
   * low connection limit an unattended sync that collides with playback is a
   * worse problem than a catalogue that is a day out of date.
   */
  autoRefreshHours: number
  /** Refresh the guide as part of an automatic refresh. */
  autoRefreshEpg: boolean
  /** Result of the last automatic refresh, for the Settings screen. */
  lastAutoRefresh: AutoRefreshReport | null
  /** Scales the whole interface. 1 is the design size. */
  uiScale: number
  /**
   * Sidebar reduced to a rail of icons.
   *
   * The user's own choice. A narrow window collapses the sidebar regardless,
   * without changing this — so widening the window restores what they picked.
   */
  sidebarCollapsed: boolean
  /**
   * Live TV reduced to the picture, with the category and channel lists
   * hidden.
   *
   * Clicking Live TV in the sidebar while already on it toggles this, the way
   * clicking the sidebar toggle folds the sidebar. The toolbar carries a
   * button for it too, because a gesture with no visible control is a gesture
   * nobody finds.
   */
  liveListsCollapsed: boolean
  /**
   * Widths of the Live TV category and channel lists, in pixels.
   *
   * Channel names arrive from the provider and are as long as the provider
   * felt like making them, so no default fits every account: a list that
   * reads perfectly against one playlist is all ellipses against the next.
   * Dragging the separator is the only answer that does not guess.
   *
   * Clamped on the way in as well as while dragging, because a width is a
   * number in a file somebody can edit, and a restore from a wider screen
   * should not leave the picture with nowhere to go.
   */
  liveCategoryWidth: number
  liveChannelWidth: number
  /** Channel ids pinned to the multi-view tiles, by position. */
  multiViewChannels: (number | null)[]
  /** Tiles across and down in multi-view. */
  multiViewColumns: number
  multiViewRows: number
  /** ISO 639 codes, most preferred first, used to auto-pick an audio track. */
  preferredAudioLanguages: string[]
  /** Same for subtitles. Empty means subtitles stay off unless chosen. */
  preferredSubtitleLanguages: string[]

  /**
   * How subtitles look. The browser draws cues itself and only honours a short
   * list of properties on them, so these are exactly the ones it honours —
   * there is deliberately no vertical position here, because where a line sits
   * is decided by the subtitle file, not by CSS.
   */
  subtitleScale: number
  subtitleColor: string
  subtitleBackground: string
  subtitleBackgroundOpacity: number
  /** What keeps the text readable with no box behind it. */
  subtitleEdge: 'none' | 'shadow' | 'outline'
  subtitleFont: 'sans' | 'serif' | 'mono'

  language: 'en' | 'de' | 'tr'
}

/**
 * `fit` letterboxes and never distorts — the safe default. `fill` crops to
 * cover the window, which is how you get rid of black bars baked into the
 * stream. `stretch` distorts. The two ratios force a display aspect for
 * providers that declare the wrong one.
 */
export type VideoFit = 'fit' | 'fill' | 'stretch' | '16:9' | '4:3'

export const VIDEO_FITS: { value: VideoFit; label: string; hint: string }[] = [
  { value: 'fit', label: 'Fit', hint: 'Show the whole picture. Never distorts.' },
  { value: 'fill', label: 'Fill', hint: 'Crop to fill the window. Removes baked-in black bars.' },
  { value: 'stretch', label: 'Stretch', hint: 'Fill the window exactly. Distorts the picture.' },
  { value: '16:9', label: '16:9', hint: 'Force widescreen, for a stream that declares the wrong shape.' },
  { value: '4:3', label: '4:3', hint: 'Force the old TV shape.' }
]

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  // The teal from the mark, so a fresh install matches its own icon.
  accentColor: '#22b58f',
  hardwareAcceleration: true,
  tvNavigation: false,
  resumeLastChannel: true,
  volume: 0.8,
  muted: false,
  recordingsPath: null,
  recordingTemplate: DEFAULT_TEMPLATE,
  downloadsPath: null,
  ffmpegPath: null,
  maxConcurrentDownloads: 1,
  showStreamStats: false,
  singleConnection: false,
  sourceFailover: 'ask',
  autoCheckUpdates: null,
  lastUpdateCheck: null,
  knownUpdateVersion: null,
  knownUpdateUrl: null,
  dismissedUpdate: null,
  autoRefreshHours: 0,
  autoRefreshEpg: true,
  lastAutoRefresh: null,
  videoFit: 'fit',
  videoZoom: 1,
  uiScale: 1,
  sidebarCollapsed: false,
  liveListsCollapsed: false,
  liveCategoryWidth: 210,
  liveChannelWidth: 320,
  multiViewChannels: [null, null, null, null],
  multiViewColumns: 2,
  multiViewRows: 2,
  preferredAudioLanguages: [],
  preferredSubtitleLanguages: [],
  subtitleScale: 1,
  subtitleColor: '#ffffff',
  subtitleBackground: '#000000',
  subtitleBackgroundOpacity: 0.72,
  subtitleEdge: 'shadow',
  subtitleFont: 'sans',
  language: 'en'
}

/* ------------------------------------------------------------------ */
/* VOD                                                                 */
/* ------------------------------------------------------------------ */

export interface VodInfo {
  channelId: number
  plot: string | null
  cast: string | null
  director: string | null
  genre: string | null
  releaseDate: string | null
  rating: number | null
  durationSecs: number | null
  backdropUrl: string | null
  trailerId: string | null
}

export interface SeriesEpisode {
  id: number
  channelId: number
  externalId: string
  season: number
  episode: number
  title: string
  plot: string | null
  durationSecs: number | null
  containerExtension: string | null
  stillUrl: string | null
  /** Joined playback state. */
  positionSecs: number
  completed: boolean
}

export interface SeriesSeason {
  season: number
  episodes: SeriesEpisode[]
}

export type ProgressItemType = 'movie' | 'episode'

export interface ProgressPatch {
  itemType: ProgressItemType
  itemId: number
  channelId: number
  positionSecs: number
  durationSecs: number
}

export interface ContinueWatchingItem {
  itemType: ProgressItemType
  itemId: number
  channelId: number
  /** Movie title, or "Series — S02E05 Title". */
  title: string
  posterUrl: string | null
  positionSecs: number
  durationSecs: number
  updatedAt: number
}

/* ------------------------------------------------------------------ */
/* EPG                                                                 */
/* ------------------------------------------------------------------ */

export interface EpgRefreshResult {
  playlistId: number
  programmes: number
  matchedChannels: number
  unmatchedChannels: number
  sourceUrl: string
  durationMs: number
}

export interface EpgGuideChannel {
  epgChannelId: string
  displayName: string
  iconUrl: string | null
}

export interface EpgMatchRow {
  channelId: number
  channelName: string
  logoUrl: string | null
  /** What the provider advertised, which may be empty or wrong. */
  providerEpgId: string | null
  /** The correction in force, if any. */
  overrideId: string | null
  /** True when the matcher chose the override rather than the user. */
  overrideAuto: boolean
  /** Name of the guide channel currently in use. */
  matchedName: string | null
  /** The source that guide channel comes from, when it is a different one. */
  matchedSource: string | null
  /** Whether the effective id resolves to guide data at all. */
  matched: boolean
}

export interface EpgMatchSuggestion {
  epgChannelId: string
  displayName: string
  score: number
  sourceId: number
  /** Set when the entry is in another source's guide. */
  sourceName: string | null
}

export interface EpgAutoMatchResult {
  examined: number
  matched: number
  /** Of those, how many are in another source's guide. */
  borrowed: number
  /** Listed for several countries, with nothing to say which. */
  ambiguous: number
  /** In no guide at all, so there is nothing to choose. */
  absent: number
}

export interface EpgState {
  /** Null when this source has no guide and uses the ones of other sources. */
  refreshedAt: number | null
  programmeCount: number
  matchedChannels: number
  sourceUrl: string | null
}

export interface GuideRow {
  channel: Channel
  programmes: EpgProgram[]
}

export interface GuideWindow {
  startsAt: number
  endsAt: number
  rows: GuideRow[]
  totalChannels: number
}

/* ------------------------------------------------------------------ */
/* Recording                                                           */
/* ------------------------------------------------------------------ */

export type RecordingStatus = 'scheduled' | 'recording' | 'completed' | 'failed' | 'cancelled'

export interface Recording {
  id: number
  channelId: number | null
  playlistId: number | null
  title: string
  channelName: string
  filePath: string | null
  status: RecordingStatus
  error: string | null
  /**
   * Something worth knowing about a recording that is otherwise running
   * normally — at present, that it is sharing the account's connections with
   * something else and both may suffer. Not a failure; see `error` for that.
   */
  warning: string | null
  startsAt: number
  endsAt: number
  startedAt: number | null
  finishedAt: number | null
  bytes: number
  createdAt: number
}

export interface RecordingRequest {
  channelId: number
  title: string
  /** Omitted for "record now". */
  startsAt?: number
  endsAt: number
  /** Minutes added before and after a scheduled programme. */
  padBeforeMinutes?: number
  padAfterMinutes?: number
}

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface Download {
  id: number
  itemType: ProgressItemType
  itemId: number
  channelId: number | null
  playlistId: number | null
  title: string
  /** "S02E05 - The Escape" for episodes, null for films. */
  subtitle: string | null
  posterUrl: string | null
  filePath: string | null
  status: DownloadStatus
  error: string | null
  bytesTotal: number
  bytesDone: number
  createdAt: number
  finishedAt: number | null
  /** Bytes per second, present only while running. */
  speed?: number
}

export interface DownloadRequest {
  itemType: ProgressItemType
  /** Movie: the channel id. Episode: the series_episodes row id. */
  itemId: number
  channelId: number
  title: string
  subtitle?: string | null
  posterUrl?: string | null
}

/* ------------------------------------------------------------------ */
/* Parental controls                                                   */
/* ------------------------------------------------------------------ */

export interface ParentalStatus {
  /** A PIN has been set. The PIN itself never leaves the main process. */
  enabled: boolean
  /** Locked content is visible right now because the PIN was entered. */
  unlocked: boolean
  lockedCategoryIds: number[]
  /** Titles containing any of these words are hidden while locked. */
  keywords: string[]
  /** Hide anything the provider or the parser marked as adult. */
  lockAdult: boolean
  /** Minutes of inactivity before the lock re-engages. 0 keeps it open. */
  autoLockMinutes: number
}

export interface ParentalRules {
  lockedCategoryIds: number[]
  keywords: string[]
  lockAdult: boolean
  autoLockMinutes: number
}

/* ------------------------------------------------------------------ */
/* Backup                                                              */
/* ------------------------------------------------------------------ */

export interface BackupOptions {
  /** Include provider passwords. Requires a passphrase, and encrypts the file. */
  includeCredentials: boolean
  passphrase?: string
}

export interface BackupSummary {
  filePath: string
  playlists: number
  favorites: number
  history: number
  progress: number
  encrypted: boolean
  bytes: number
}

export interface RestoreOptions {
  filePath: string
  passphrase?: string
  /** 'merge' keeps what is already there; 'replace' clears it first. */
  mode: 'merge' | 'replace'
}

export interface RestoreSummary {
  playlists: number
  favorites: number
  history: number
  progress: number
  settingsRestored: boolean
  /** Sources whose password was not in the backup and must be re-entered. */
  needCredentials: string[]
}

export interface SearchResults {
  live: ChannelWithState[]
  movies: ChannelWithState[]
  series: ChannelWithState[]
  /** Total matches before the per-section cap, so the UI can say "of 340". */
  totals: { live: number; movies: number; series: number }
}

export interface MediaCapabilities {
  /** False when no working ffmpeg was found; MPEG-TS and recording are then unavailable. */
  ffmpeg: boolean
  /** Where the working binary came from: bundled, system PATH, or a configured folder. */
  ffmpegSource: string
  ffprobe: boolean
  recordingsPath: string | null
}

export interface MediaTrack {
  /** Position among tracks of this type, which is what ffmpeg's -map 0:a:N wants. */
  index: number
  codec: string
  /** ISO 639 code as the container declares it, e.g. "ger", "eng", "tur". */
  language: string | null
  /** Human-readable name for the picker: "German", "English (Commentary)". */
  label: string
  title: string | null
  /** Audio only. */
  channels: number | null
  isDefault: boolean
  isForced: boolean
  /**
   * Subtitles only. Text subtitles convert to WebVTT; bitmap ones (PGS, DVB,
   * VobSub) can only be burned into the picture.
   */
  isTextBased: boolean
}

export interface MediaTracks {
  audio: MediaTrack[]
  subtitle: MediaTrack[]
}

/** What the provider declares about the picture, read during the probe. */
export interface VideoInfo {
  codec: string | null
  width: number | null
  height: number | null
  /** Frames per second as declared by the container. */
  fps: number | null
  /** Bits per second, when the container states one. */
  bitrate: number | null
  /*
   * The four properties that decide whether the GPU will take the picture.
   *
   * A controlled test settled that LiberCast's fragmented-MP4 muxing is not
   * what costs the player hardware decoding: the same clip muxed the plain way
   * and the LiberCast way both got `D3D11VideoDecoder`. So the difference is
   * in the stream itself, and these are the properties that usually account
   * for it — an interlaced source above all, which broadcast IPTV very often
   * is and which Chromium's D3D11 decoder declines outright.
   *
   * Read rather than acted on. The player does not change its behaviour from
   * these; they are here to be shown, so that the next time this question is
   * asked it costs a glance.
   */
  /** "High", "Main", "High 10"… as the container declares it. */
  profile: string | null
  /** 40 means level 4.0. */
  level: number | null
  /** "yuv420p", "yuv420p10le"… */
  pixelFormat: string | null
  /** 'progressive', 'tt', 'bb', 'tb', 'bt' — or null when nothing is declared. */
  fieldOrder: string | null
  /** null when the stream declares no field order, which is not a claim either way. */
  interlaced: boolean | null
}

/** A subtitle file the user opened themselves, already converted to WebVTT. */
/**
 * Searching OpenSubtitles for a subtitle to go with what is playing.
 *
 * The feature is off until the user supplies their own API key: LiberCast
 * ships none, because its source is public and a shipped key would be
 * extractable — and the account revoked over somebody else's abuse would be
 * the maintainer's. Signing in is separate and optional; it raises the
 * download allowance rather than unlocking anything.
 */
export interface SubtitleSearch {
  query: string
  /** ISO 639-2B codes, as the service expects them. Empty means any. */
  languages: string[]
  year?: number | null
  season?: number
  episode?: number
}

/** One result, reduced to what somebody choosing between them needs. */
export interface SubtitleHit {
  fileId: number
  fileName: string
  language: string | null
  /** The film or episode the service matched, where it named one. */
  title: string | null
  downloads: number
  hearingImpaired: boolean
}

/**
 * What is left of the user's download allowance.
 *
 * The user's, not the key's: five a day anonymously, ten to a thousand signed
 * in. Reported so the interface can say how many remain rather than letting
 * somebody discover the limit by hitting it.
 */
export interface SubtitleQuota {
  remaining: number | null
  /** When the allowance refills, as the service words it. */
  resetsAt: string | null
}

/** Whether subtitle search is usable, and who it is signed in as. */
export interface SubtitleSearchStatus {
  /** False until the user sets an API key. Nothing works without one. */
  configured: boolean
  signedIn: boolean
  quota: SubtitleQuota | null
}

export interface ExternalSubtitle {
  label: string
  filePath: string
  vtt: string
  /** Cue count, so the UI can say when a file parsed to nothing. */
  cues: number
}

/**
 * The picture is coming from somewhere other than the source that was asked
 * for.
 *
 * Carries both channel ids, not just names, because the only useful reply to
 * "now playing from Backup Source" is "that is the wrong channel" — and acting
 * on that means naming the pair, not the words on screen.
 */
export interface SwitchedSource {
  channelName: string
  from: string
  to: string
  /** The channel the user asked for. */
  requestedChannelId: number
  /** The channel actually playing. */
  alternateChannelId: number
}

export interface StreamSession {
  id: string
  url: string
  seekable: boolean
  durationSecs: number | null
  pipeline: string
  tracks: MediaTracks
  video: VideoInfo | null
  /** Selections actually applied, after preferred-language matching. */
  audioTrack: number | null
  subtitleTrack: number | null
  /** Loopback URL streaming WebVTT cues, when a text subtitle is selected. */
  subtitlesUrl: string | null
  /** True when the subtitle had to be rendered into the picture. */
  subtitlesBurnedIn: boolean
  /**
   * True when the element's clock is a position in the source rather than time
   * since this stream started.
   *
   * Seeking with a stream copy can only begin at a keyframe, so a stream opened
   * at 30:00 really starts a little before it. On an absolute timeline the
   * player reports where it actually is instead of where it asked to be.
   */
  absoluteTimeline: boolean
  /**
   * A problem found before playback started, which the app decided to play
   * through anyway. Shown only if playback then fails.
   */
  warning: string | null
  /**
   * Set when this is the same channel from a different provider.
   *
   * The switch is silent as it happens — a dialog at the moment of a goal is
   * worse than the outage — but it is reported afterwards, so a source that
   * keeps dying is visible rather than mysterious.
   */
  switched: SwitchedSource | null
  /**
   * The channel actually playing, which is not the one asked for after a
   * failover.
   *
   * The player needs it to tell the opener what died: a stream that opens and
   * then stops is a failure the main process never sees, so without this the
   * retry would go straight back to the source that just failed.
   */
  playingChannelId: number | null
}

/**
 * Another provider's channel that might be the one you asked for.
 *
 * Offered rather than played, because the name was close but not identical —
 * the case where "Alto Sports 2" has turned into "Alto Sports 2 Turkey".
 */
export interface AlternateOffer {
  channelId: number
  /** The name on the other provider, shown as-is: the difference is the point. */
  channelName: string
  sourceName: string
}

/**
 * Nothing played, and here is what else might be the same channel.
 *
 * `reason` is why the source the user actually asked for did not play, kept
 * so declining an offer still ends with the honest error rather than silence.
 */
export interface AlternateChoice {
  reason: string
  channelName: string
  fromSource: string
  offers: AlternateOffer[]
}

/**
 * Either a stream, or a question.
 *
 * A union rather than an optional field on the session: an opened stream and
 * an unanswered question have nothing in common, and making the caller choose
 * a branch is what stops a half-filled session being played by accident.
 */
export type StreamOpenResult =
  | { playing: StreamSession; choose: null }
  | { playing: null; choose: AlternateChoice }

export interface PlayerFailure {
  /** `MediaError.code`; 3 is a decode failure. Null when the picture merely stalled. */
  code: number | null
  message: string
  /** How long the stream had been open, so an early death can be told from a late one. */
  afterMs: number
}

export interface StreamRequest {
  source: StreamSource
  seekSecs?: number
  /**
   * Channels already found dead, which failover must not try again.
   *
   * A stream that opened and then died is not an error the opener ever saw, so
   * the player has to say so on the retry — otherwise the second attempt goes
   * straight back to the source that just failed.
   */
  exclude?: number[]
  /**
   * What the media element said when it gave up on the previous attempt.
   *
   * ffmpeg cannot report this: it copied the stream without complaint, and the
   * refusal happened afterwards, in a decoder the main process never sees.
   */
  playerError?: PlayerFailure
  /**
   * Alternates the user has looked at and approved.
   *
   * Failover will play a channel whose name is only similar when, and only
   * when, its id is in here — which is to say after somebody read the name and
   * said yes. Without it an uncertain match is offered, never played.
   */
  allow?: number[]
  /** Identifies the calling player, so its previous session can be retired. */
  owner?: string
  /** Index within the audio tracks. Omitted means "pick by preference". */
  audioTrack?: number
  /** Index within the subtitle tracks, or null for none. */
  subtitleTrack?: number | null
}

export type StreamSource =
  | { type: 'channel'; id: number }
  /**
   * A window of a live channel's archive, replayed.
   *
   * Carries the times rather than a programme id because the archive is
   * addressed by clock, not by catalogue: the guide entry is only how the user
   * picked the window.
   */
  | { type: 'catchup'; id: number; startsAt: number; endsAt: number }
  | { type: 'episode'; id: number }
  | { type: 'recording'; id: number }
  | { type: 'download'; id: number }

export interface Result<T> {
  ok: boolean
  data?: T
  error?: string
}

/**
 * What TMDB knows about a title.
 *
 * Kept apart from the provider's own fields rather than merged into them, so
 * that what the provider said and what was looked up stay distinguishable —
 * which matters the day a match turns out to be wrong.
 */
export interface TmdbMeta {
  tmdbId: number
  title: string | null
  plot: string | null
  posterUrl: string | null
  backdropUrl: string | null
  year: number | null
  /** Out of 10, to one decimal. */
  rating: number | null
  genres: string[]
  /** The top of the billing, not the whole cast. */
  cast: string[]
  director: string | null
  runtimeSecs: number | null
}

/** Whether metadata lookup is set up, for the Settings screen. */
export interface TmdbStatus {
  hasKey: boolean
  /** Off entirely until the user supplies a key. */
  enabled: boolean
}

/**
 * A snapshot of the installation, for a bug report.
 *
 * Deliberately all facts and no conclusions: which binaries were resolved and
 * from where, what Chromium says about the GPU, what the user has switched on.
 * Whoever reads it draws the conclusion.
 */
export interface DiagnosticsReport {
  generatedAt: number
  app: { version: string; packaged: boolean }
  runtime: { electron: string; chrome: string; node: string; v8: string }
  system: { platform: string; arch: string; release: string; memoryGb: number }
  gpu: {
    /** Chromium's own feature table, verbatim — names and values both. */
    features: Record<string, string>
    /** The Settings switch, which is not the same as what Chromium decided. */
    accelerationEnabled: boolean
  }
  media: {
    ffmpeg: string | null
    ffmpegSource: string
    /** What re-encodes a channel the player cannot decode as sent. */
    encoder: string
    ffprobe: string | null
    ffprobeSource: string
  }
  /**
   * What the app currently has open against each provider.
   *
   * In the report because the single most confusing thing an IPTV player does
   * is degrade under its own connection limit: the picture freezes, or the
   * sound slides behind, and nothing on screen connects it to the recording
   * that started two minutes earlier. A line naming what is open answers that
   * in one glance, for the user and for whoever reads the bug report.
   */
  connections: {
    source: string
    /** What the provider says the account allows; 0 when it never said. */
    limit: number
    /** "playback (Vale One)", "recording (Orion)" — never a URL. */
    inUse: string[]
  }[]
  logPath: string | null
}
