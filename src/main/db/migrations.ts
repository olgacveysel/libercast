import type Database from 'better-sqlite3'

export interface Migration {
  version: number
  name: string
  up: string
}

/**
 * Forward-only migrations. Never edit a shipped entry — append a new one.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial',
    up: `
      CREATE TABLE playlists (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        name              TEXT    NOT NULL,
        kind              TEXT    NOT NULL CHECK (kind IN ('xtream','m3u','stalker')),
        url               TEXT    NOT NULL DEFAULT '',
        file_path         TEXT,
        username          TEXT,
        mac_address       TEXT,
        epg_url           TEXT,
        epg_offset_min    INTEGER NOT NULL DEFAULT 0,
        user_agent        TEXT,
        referrer          TEXT,
        enabled           INTEGER NOT NULL DEFAULT 1,
        sort_order        INTEGER NOT NULL DEFAULT 0,
        last_synced_at    INTEGER,
        created_at        INTEGER NOT NULL
      );

      CREATE TABLE categories (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id   INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        external_id   TEXT    NOT NULL,
        name          TEXT    NOT NULL,
        kind          TEXT    NOT NULL CHECK (kind IN ('live','movie','series')),
        sort_order    INTEGER NOT NULL DEFAULT 0,
        UNIQUE (playlist_id, kind, external_id)
      );

      CREATE TABLE channels (
        id                    INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id           INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        category_id           INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        external_id           TEXT    NOT NULL,
        name                  TEXT    NOT NULL,
        name_folded           TEXT    NOT NULL,
        number                INTEGER,
        logo_url              TEXT,
        epg_channel_id        TEXT,
        stream_url            TEXT    NOT NULL,
        container_extension   TEXT,
        is_adult              INTEGER NOT NULL DEFAULT 0,
        hidden                INTEGER NOT NULL DEFAULT 0,
        added_at              INTEGER NOT NULL,
        seen_at               INTEGER NOT NULL,
        UNIQUE (playlist_id, external_id)
      );

      CREATE INDEX idx_channels_category   ON channels(category_id);
      CREATE INDEX idx_channels_playlist   ON channels(playlist_id, hidden);
      CREATE INDEX idx_channels_folded     ON channels(playlist_id, name_folded);
      CREATE INDEX idx_channels_epg        ON channels(epg_channel_id);

      CREATE TABLE favorites (
        channel_id  INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
        added_at    INTEGER NOT NULL
      );

      CREATE TABLE watch_history (
        channel_id      INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
        last_watched_at INTEGER NOT NULL,
        watch_count     INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX idx_history_recent ON watch_history(last_watched_at DESC);

      CREATE TABLE epg_programs (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id     INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        epg_channel_id  TEXT    NOT NULL,
        title           TEXT    NOT NULL,
        description     TEXT,
        category        TEXT,
        starts_at       INTEGER NOT NULL,
        ends_at         INTEGER NOT NULL
      );

      CREATE INDEX idx_epg_lookup ON epg_programs(epg_channel_id, starts_at, ends_at);
      CREATE INDEX idx_epg_prune  ON epg_programs(ends_at);

      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `
  },
  {
    version: 2,
    name: 'content-kinds-vod-and-progress',
    up: `
      -- v1 stored the content kind only on categories, so the per-playlist
      -- prune at the end of an import could not tell live channels from movies
      -- and deleted whatever the current import did not touch. Channels carry
      -- their own kind now and the prune is scoped by it.
      ALTER TABLE channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'live';

      UPDATE channels
      SET kind = COALESCE(
        (SELECT c.kind FROM categories c WHERE c.id = channels.category_id),
        CASE
          WHEN channels.external_id LIKE 'vod:%'    THEN 'movie'
          WHEN channels.external_id LIKE 'series:%' THEN 'series'
          ELSE 'live'
        END
      );

      CREATE INDEX idx_channels_kind ON channels(playlist_id, kind, hidden);

      -- Extended VOD metadata, fetched lazily per title and cached.
      CREATE TABLE vod_info (
        channel_id     INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
        plot           TEXT,
        cast_list      TEXT,
        director       TEXT,
        genre          TEXT,
        release_date   TEXT,
        rating         REAL,
        duration_secs  INTEGER,
        backdrop_url   TEXT,
        trailer_id     TEXT,
        fetched_at     INTEGER NOT NULL
      );

      -- Episodes are expanded on demand: fetching them for every series up
      -- front would mean thousands of requests per sync.
      CREATE TABLE series_episodes (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id          INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        external_id         TEXT    NOT NULL,
        season              INTEGER NOT NULL,
        episode             INTEGER NOT NULL,
        title               TEXT    NOT NULL,
        plot                TEXT,
        duration_secs       INTEGER,
        container_extension TEXT,
        still_url           TEXT,
        UNIQUE (channel_id, external_id)
      );

      CREATE INDEX idx_episodes_series ON series_episodes(channel_id, season, episode);

      -- One row per playable VOD item. Series episodes and movies share the
      -- table so Continue Watching is a single ordered query.
      CREATE TABLE playback_progress (
        item_type     TEXT    NOT NULL CHECK (item_type IN ('movie','episode')),
        item_id       INTEGER NOT NULL,
        channel_id    INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        position_secs REAL    NOT NULL,
        duration_secs REAL    NOT NULL,
        completed     INTEGER NOT NULL DEFAULT 0,
        updated_at    INTEGER NOT NULL,
        PRIMARY KEY (item_type, item_id)
      );

      CREATE INDEX idx_progress_recent  ON playback_progress(updated_at DESC);
      CREATE INDEX idx_progress_channel ON playback_progress(channel_id);

      -- Records which XMLTV ids a playlist's EPG refresh actually matched, so
      -- the guide can report coverage instead of silently showing nothing.
      CREATE TABLE epg_state (
        playlist_id      INTEGER PRIMARY KEY REFERENCES playlists(id) ON DELETE CASCADE,
        refreshed_at     INTEGER NOT NULL,
        programme_count  INTEGER NOT NULL,
        matched_channels INTEGER NOT NULL,
        source_url       TEXT
      );
    `
  },
  {
    version: 3,
    name: 'recordings',
    up: `
      CREATE TABLE recordings (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id    INTEGER REFERENCES channels(id) ON DELETE SET NULL,
        playlist_id   INTEGER REFERENCES playlists(id) ON DELETE CASCADE,
        -- Denormalized so a finished recording survives the channel being
        -- renamed, moved to another category, or dropped by the provider.
        title         TEXT    NOT NULL,
        channel_name  TEXT    NOT NULL,
        file_path     TEXT,
        status        TEXT    NOT NULL CHECK (status IN ('scheduled','recording','completed','failed','cancelled')),
        error         TEXT,
        starts_at     INTEGER NOT NULL,
        ends_at       INTEGER NOT NULL,
        started_at    INTEGER,
        finished_at   INTEGER,
        bytes         INTEGER NOT NULL DEFAULT 0,
        created_at    INTEGER NOT NULL
      );

      CREATE INDEX idx_recordings_status ON recordings(status, starts_at);
      CREATE INDEX idx_recordings_recent ON recordings(created_at DESC);
    `
  },
  {
    version: 4,
    name: 'downloads',
    up: `
      CREATE TABLE downloads (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        -- Deliberately the same (type, id) pair playback_progress uses, so a
        -- film watched half online resumes at the same point once downloaded.
        item_type     TEXT    NOT NULL CHECK (item_type IN ('movie','episode')),
        item_id       INTEGER NOT NULL,
        channel_id    INTEGER REFERENCES channels(id) ON DELETE CASCADE,
        playlist_id   INTEGER REFERENCES playlists(id) ON DELETE CASCADE,
        title         TEXT    NOT NULL,
        subtitle      TEXT,
        poster_url    TEXT,
        file_path     TEXT,
        status        TEXT    NOT NULL CHECK (status IN ('queued','downloading','paused','completed','failed','cancelled')),
        error         TEXT,
        bytes_total   INTEGER NOT NULL DEFAULT 0,
        bytes_done    INTEGER NOT NULL DEFAULT 0,
        created_at    INTEGER NOT NULL,
        finished_at   INTEGER,
        UNIQUE (item_type, item_id)
      );

      CREATE INDEX idx_downloads_status ON downloads(status, created_at);
    `
  },
  {
    version: 5,
    name: 'epg-channel-matching',
    up: `
      -- The channel declarations from the XMLTV feed. Without them the only
      -- way to connect a channel to the guide is an exact tvg-id match, which
      -- is exactly what fails on most providers.
      CREATE TABLE epg_channels (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id    INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        epg_channel_id TEXT    NOT NULL,
        display_name   TEXT    NOT NULL,
        name_folded    TEXT    NOT NULL,
        icon_url       TEXT,
        UNIQUE (playlist_id, epg_channel_id)
      );

      CREATE INDEX idx_epg_channels_name ON epg_channels(playlist_id, name_folded);

      -- The guide id actually used, when it differs from what the provider
      -- advertised. Kept separate from epg_channel_id so a re-sync, which
      -- overwrites the provider's value, cannot wipe the user's correction.
      ALTER TABLE channels ADD COLUMN epg_override_id TEXT;

      -- Marks an override the matcher chose. Re-running auto-match may replace
      -- these; a manual choice is never touched.
      ALTER TABLE channels ADD COLUMN epg_override_auto INTEGER NOT NULL DEFAULT 0;

      CREATE INDEX idx_channels_epg_override ON channels(epg_override_id);
    `
  },
  {
    version: 6,
    name: 'epg-reminders',
    up: `
      -- A reminder is deliberately a copy of the programme rather than a
      -- reference to it. The epg_programs table is emptied and rebuilt on every
      -- guide refresh, so a foreign key there would delete the user's reminders
      -- as a side effect of updating the guide.
      CREATE TABLE epg_reminders (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id   INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        title        TEXT    NOT NULL,
        starts_at    INTEGER NOT NULL,
        ends_at      INTEGER NOT NULL,
        -- How long before the start to notify. 0 means at the start.
        lead_minutes INTEGER NOT NULL DEFAULT 5,
        -- Set when the notification has been shown, so a restart does not
        -- replay every reminder that already fired.
        notified_at  INTEGER,
        created_at   INTEGER NOT NULL,
        UNIQUE (channel_id, title, starts_at)
      );

      CREATE INDEX idx_reminders_due ON epg_reminders(notified_at, starts_at);
    `
  },
  {
    version: 7,
    name: 'stream-probe-cache',
    up: `
      -- What ffprobe found, kept between runs.
      --
      -- Identifying a stream costs a connection to the provider, and playing it
      -- costs a second one straight after. Most accounts allow very few at once
      -- — often one — so that pair is the difference between a channel opening
      -- and the provider refusing. A film's codecs never change, so asking
      -- again on every play is a connection spent on an answer already known.
      CREATE TABLE stream_probes (
        -- Host and path, never credentials.
        key        TEXT PRIMARY KEY,
        payload    TEXT    NOT NULL,
        -- Live and VOD expire on very different schedules.
        is_live    INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX idx_stream_probes_age ON stream_probes(updated_at);
    `
  },
  {
    version: 8,
    name: 'channel-health',
    up: `
      -- What the last favourites scan found, per channel.
      --
      -- The scan is slow by necessity — one channel at a time, because the
      -- account allows one or two connections — so throwing the answer away
      -- when the panel closes means paying for it again every time. Kept here,
      -- a favourite that failed last night is marked in the list this morning.
      CREATE TABLE channel_health (
        channel_id  INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
        ok          INTEGER NOT NULL,
        -- The provider's own wording, where it gave any.
        reason      TEXT,
        checked_at  INTEGER NOT NULL
      );

      CREATE INDEX idx_channel_health_age ON channel_health(checked_at);
    `
  },
  {
    version: 9,
    name: 'catchup-window',
    up: `
      -- How many days of this channel the panel keeps.
      --
      -- Xtream reports it per channel and it varies wildly inside one account:
      -- the sports channels often keep a week while everything else keeps
      -- none. Storing it means a finished programme can be offered for replay
      -- only where there is actually something to replay — offering it
      -- everywhere and letting the provider refuse would spend a connection to
      -- learn what the listing already said.
      ALTER TABLE channels ADD COLUMN catchup_days INTEGER NOT NULL DEFAULT 0;

      -- The panel's own timezone, as it reports it.
      --
      -- Catch-up URLs carry a start time as local wall clock on the server,
      -- not as UTC and not as the viewer's clock. Guessing the viewer's is
      -- right only while viewer and panel share a timezone, which is the
      -- common case and exactly the kind of assumption that breaks silently
      -- for everyone it does not hold for — an hour out is a programme that
      -- starts in the wrong place with nothing on screen to explain it.
      ALTER TABLE playlists ADD COLUMN server_timezone TEXT;
    `
  },
  {
    version: 10,
    name: 'cross-source-match-key',
    up: `
      -- The identifying words of a channel name, normalised.
      --
      -- Two providers almost never spell a channel the same way — "Alto
      -- Sports 2 HD", "ALTO SPORTS 2", "TR | Alto Sports 2 (Hat 1)" — so
      -- showing them as one list means grouping on something other than the
      -- name. Scoring every pair in JavaScript would mean thousands of
      -- comparisons on every keystroke, so the normalised form is computed
      -- once at import and grouped on here. Digits survive normalisation,
      -- which is what keeps Alto 2 and Alto 4 apart.
      ALTER TABLE channels ADD COLUMN match_key TEXT NOT NULL DEFAULT '';

      CREATE INDEX idx_channels_match ON channels(kind, match_key);
    `
  },
  {
    version: 11,
    name: 'failover-rejects',
    up: `
      -- "That is not my channel."
      --
      -- Two providers spell things differently enough that failover has to
      -- accept some difference, and no threshold tells a regional variant from
      -- a spelling variant: only the person watching knows that their "Alto
      -- Sports 2" is not the one with "Turkey" after it. Once they have said
      -- so, it is never offered for that channel again.
      --
      -- Keyed both ways round and cascading, because either side of the pair
      -- disappears on the next sync of either provider.
      CREATE TABLE failover_rejects (
        channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        alternate_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        rejected_at INTEGER NOT NULL,
        PRIMARY KEY (channel_id, alternate_id)
      );
    `
  },
  {
    version: 12,
    name: 'vod-list-metadata',
    up: `
      -- What a provider says about a film or show in the *list* response.
      --
      -- vod_info already holds richer metadata, but it is fetched one item at
      -- a time when a detail page is opened, so it covers the few titles
      -- somebody has clicked and nothing else. Sorting twenty thousand films
      -- by rating needs the rating on every row, which means taking what the
      -- list gives and storing it at import.
      --
      -- Nullable throughout and nullable on purpose: M3U sources carry none
      -- of this, and panels disagree about the rest. A missing value means
      -- "the provider did not say", which is different from zero.
      ALTER TABLE channels ADD COLUMN rating REAL;
      ALTER TABLE channels ADD COLUMN year INTEGER;

      -- When the provider added it, not when this installation first saw it.
      -- Our own added_at is identical for every row of a first sync, so it
      -- sorts nothing.
      ALTER TABLE channels ADD COLUMN provider_added_at INTEGER;

      -- Browsing is always scoped to one kind, so every sort starts there.
      CREATE INDEX idx_channels_vod_rating ON channels(kind, rating);
      CREATE INDEX idx_channels_vod_year   ON channels(kind, year);
      CREATE INDEX idx_channels_vod_added  ON channels(kind, provider_added_at);
    `
  },
  {
    version: 13,
    name: 'playlist-folders',
    up: `
      -- Somewhere to put sources once there are more of them than fit in a
      -- glance. A folder is a label and an order, nothing more: it owns no
      -- channels, carries no credentials and syncs nothing.
      CREATE TABLE playlist_folders (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT    NOT NULL,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        -- Whether the folder is shut in the sidebar. In the database rather
        -- than in settings because it belongs to the folder, and a folder can
        -- be deleted; a settings key would outlive it and quietly accumulate.
        collapsed   INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL
      );

      -- Null means ungrouped, which is what every existing source becomes.
      -- That is the whole migration story for anyone upgrading: the sidebar
      -- looks exactly as it did until they make a folder themselves.
      --
      -- SET NULL rather than CASCADE, emphatically. Deleting a folder must
      -- lose the grouping and nothing else; a folder delete that took four
      -- configured providers and their stored passwords with it would be a
      -- data-loss bug wearing the clothes of a tidy-up.
      ALTER TABLE playlists ADD COLUMN folder_id INTEGER
        REFERENCES playlist_folders(id) ON DELETE SET NULL;

      CREATE INDEX idx_playlists_folder ON playlists(folder_id, sort_order);
    `
  },
  {
    version: 14,
    name: 'tmdb-metadata',
    up: `
      -- What TMDB said about a title, kept apart from what the provider said.
      --
      -- A separate table rather than more columns on the channels table, for two
      -- reasons. The provider's own values must stay untouched: the whole
      -- point of this feature is filling gaps, and a merged row makes "the
      -- provider sent no plot" and "TMDB supplied one" the same state, which
      -- is exactly the distinction needed the day a match turns out to be
      -- wrong. And a sync rewrites channel rows; metadata that survived a
      -- re-sync only by luck would be fetched again every time.
      CREATE TABLE tmdb_meta (
        channel_id    INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
        -- Null means "looked up and found nothing", which is a real answer
        -- and has to be distinguishable from "not looked up yet" — otherwise
        -- every 24/7 channel in a VOD category is searched for on every
        -- visit, for ever.
        tmdb_id       INTEGER,
        title         TEXT,
        plot          TEXT,
        poster_url    TEXT,
        backdrop_url  TEXT,
        year          INTEGER,
        rating        REAL,
        genres        TEXT,
        cast_names    TEXT,
        director      TEXT,
        runtime_secs  INTEGER,
        fetched_at    INTEGER NOT NULL
      );

      CREATE INDEX idx_tmdb_fetched ON tmdb_meta(fetched_at);
    `
  },
  {
    version: 15,
    name: 'merged-grouping',
    up: `
      -- Which group a channel belongs to in the all-sources list, resolved
      -- once instead of on every read.
      --
      -- The merged list collapses the same channel across providers, and
      -- working out the groups means normalising every name, finding which
      -- country prefixes may be dropped, and checking that each unprefixed
      -- form is claimed by only one prefix. That is a pass over the whole
      -- catalogue, and it was being made again for every page and every
      -- keystroke: measured at 480 ms a page on 150,000 channels, with
      -- another 164 for the count beside it.
      --
      -- None of it depends on anything that changes between reads. The
      -- answer is a function of the names and the providers, so it is
      -- resolved when the catalogue changes and stored here.
      ALTER TABLE channels ADD COLUMN group_key TEXT NOT NULL DEFAULT '';

      -- The provider's position in the user's own ordering, copied onto the
      -- row.
      --
      -- It lives on the playlist, and reading it there means joining a second
      -- table to decide which copy of a channel represents its group — which
      -- is what stops the grouping being answered from an index alone.
      -- Copied rather than joined, and kept in step when sources are
      -- reordered.
      ALTER TABLE channels ADD COLUMN playlist_sort INTEGER NOT NULL DEFAULT 0;

      -- Ordered by group so that counting the providers per group and
      -- choosing each group's representative are one streamed pass with no
      -- sort, and covering so that pass never has to touch a row.
      CREATE INDEX idx_channels_group
        ON channels(kind, hidden, group_key, playlist_sort, id, playlist_id);

      -- Filled in here rather than left to the next sync.
      --
      -- The column defaults to the empty string, and an empty key is a key
      -- like any other: every channel in the catalogue would share it, and
      -- the merged list would collapse to a single row until each source
      -- happened to be refreshed. An upgrade must not break a screen and
      -- then wait to be rescued.
      --
      -- The same resolution rebuildGrouping performs, written out because
      -- a migration runs against the schema it is upgrading and cannot call
      -- into code that expects the finished one.
      UPDATE channels
         SET playlist_sort = COALESCE(
               (SELECT p.sort_order FROM playlists p WHERE p.id = channels.playlist_id), 0);

      UPDATE channels
         SET group_key = (
               WITH raw AS (
                 SELECT ch.id,
                        CASE WHEN ch.match_key = '' THEN 'id:' || ch.id ELSE ch.match_key END AS gkey
                 FROM channels ch
               ),
               keys AS (SELECT DISTINCT gkey FROM raw),
               usable AS (
                 SELECT CASE WHEN instr(k.gkey, ' ') BETWEEN 2 AND 4
                              AND substr(k.gkey, 1, instr(k.gkey, ' ') - 1) NOT GLOB '*[0-9]*'
                             THEN substr(k.gkey, instr(k.gkey, ' ') + 1) END AS base
                 FROM keys k
                 WHERE base IS NOT NULL
                   AND base IN (SELECT gkey FROM keys)
                 GROUP BY base
                 HAVING COUNT(DISTINCT substr(k.gkey, 1, instr(k.gkey, ' ') - 1)) = 1
               )
               SELECT COALESCE(
                        (SELECT u.base FROM usable u
                          WHERE u.base = CASE WHEN instr(r.gkey, ' ') BETWEEN 2 AND 4
                                               AND substr(r.gkey, 1, instr(r.gkey, ' ') - 1) NOT GLOB '*[0-9]*'
                                              THEN substr(r.gkey, instr(r.gkey, ' ') + 1) END),
                        r.gkey)
               FROM raw r WHERE r.id = channels.id);
    `
  },
  {
    version: 16,
    name: 'merged-search',
    up: `
      -- The same index, now carrying the name it is searched by.
      --
      -- Grouping the all-sources list became fast once the index was ordered
      -- by group and covered everything the grouping needed. Searching it did
      -- not: the filter is on name_folded, which was not in the index, so a
      -- search had to fetch every row to read a column it could have been
      -- handed. 271 ms for one search over 150,000 channels.
      --
      -- Carrying the name costs about 9 MB on a catalogue that size, against
      -- 27 MB for all the other indexes together, and takes the search to
      -- 83 ms — or 38 for two words, because a more selective filter leaves
      -- fewer rows to group.
      DROP INDEX IF EXISTS idx_channels_group;

      CREATE INDEX idx_channels_group
        ON channels(kind, hidden, group_key, playlist_sort, id, playlist_id, name_folded);
    `
  },
  {
    version: 17,
    name: 'connection-limit',
    up: `
      -- How many connections the provider says the account may hold at once.
      --
      -- It arrives free with the authentication every sync already performs,
      -- and until now it was read once in Settings and thrown away. Keeping it
      -- lets the app answer a question it could not answer before: whether
      -- starting a recording will cost the user the picture they are watching.
      --
      -- Zero means unknown, which is the honest default and what plenty of
      -- panels report. Nothing may treat zero as a limit of none.
      ALTER TABLE playlists ADD COLUMN max_connections INTEGER NOT NULL DEFAULT 0;
    `
  },
  {
    version: 18,
    name: 'recording-warning',
    up: `
      -- Something the user should know about a recording that is otherwise
      -- fine. Separate from "error", which means the recording did not happen:
      -- a recording that contends with playback for the account's one
      -- connection still records, it just costs the viewer their picture, and
      -- reporting that as a failure would be a lie in the other direction.
      ALTER TABLE recordings ADD COLUMN warning TEXT;
    `
  },
  {
    version: 19,
    name: 'stream-reencode',
    up: `
      -- Channels that have to be re-encoded to play, so that finding out costs
      -- one failed start rather than one per launch.
      CREATE TABLE stream_reencode (
        -- A digest of host and path. The path can carry a password.
        key        TEXT PRIMARY KEY,
        learned_at INTEGER NOT NULL
      );

      -- Two places held Xtream addresses, and an Xtream address contains the
      -- password. The catalogue rows are rebuilt from the stored credentials
      -- at play time, so they lose nothing. The probe cache fills itself again.
      UPDATE channels SET stream_url = 'xtream:' || external_id
       WHERE stream_url LIKE 'http%'
         AND playlist_id IN (SELECT id FROM playlists WHERE kind = 'xtream');
      DELETE FROM stream_probes;
    `
  },
  {
    version: 20,
    name: 'guide-from-any-source',
    up: `
      -- Which source's guide a correction points into. Empty means the
      -- channel's own, which is what every correction so far meant.
      ALTER TABLE channels ADD COLUMN epg_override_source INTEGER;

      -- The matcher's own guesses are made again under stricter rules, right
      -- after this. Those made by hand stay.
      UPDATE channels SET epg_override_id = NULL, epg_override_auto = 0
       WHERE epg_override_auto = 1;

      -- Programmes are now looked up within one source.
      DROP INDEX IF EXISTS idx_epg_lookup;
      CREATE INDEX idx_epg_by_source
        ON epg_programs(playlist_id, epg_channel_id, starts_at, ends_at);
    `
  },
  {
    version: 21,
    name: 'episode-address',
    up: `
      -- An M3U episode has an address of its own and nothing to rebuild it
      -- from. Empty for every other kind of source.
      ALTER TABLE series_episodes ADD COLUMN stream_url TEXT;
    `
  }
]

/** The migration that takes passwords out, after which the file is rewritten. */
export const REMOVES_PASSWORDS = 19

/** The migration that clears the matcher's guesses, after which it runs again. */
export const CLEARS_GUIDE_MATCHES = 20

/** Brings the schema up to date, and says which steps that took. */
export function migrate(db: Database.Database): number[] {
  const done: number[] = []
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')

  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((r) => (r as { version: number }).version)
  )

  const record = db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue
    const run = db.transaction(() => {
      db.exec(migration.up)
      record.run(migration.version, migration.name, Date.now())
    })
    run()
    done.push(migration.version)
  }
  return done
}
