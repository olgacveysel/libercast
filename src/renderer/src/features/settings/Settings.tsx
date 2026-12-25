import { useEffect, useState, type JSX } from 'react'
import type { AutoRefreshReport, FailoverMode, Playlist } from '@shared/types'
import { invoke, messageOf } from '@renderer/lib/api'
import { formatRelative } from '@renderer/lib/format'
import { useAppStore } from '@renderer/store/useAppStore'
import { IconKeyboard, IconRefresh, IconTrash } from '@renderer/ui/Icon'
import { SHORTCUTS } from '@renderer/features/player/useHotkeys'
import { LANGUAGES, useT, type TranslationKey } from '@renderer/i18n'
import { TOKENS, renderTemplate } from '@shared/filename'
import { SubtitleAppearance } from './SubtitleAppearance'
import { SubtitleSearchSection } from './SubtitleSearchSection'
import { MetadataSection } from './MetadataSection'
import { APP_NAME } from '@shared/app'
import { AccountPanel } from './AccountPanel'
import { ParentalSection } from './ParentalSection'
import { BackupSection } from './BackupSection'
import { DiagnosticsSection } from './DiagnosticsSection'
import { SettingsIndex } from './SettingsIndex'

// Teal first: it is the mark's own colour, and the default.
const ACCENTS = ['#22b58f', '#4f8cff', '#8f6bff', '#35c46b', '#f5a623', '#ff5f57']

// Keyed off the union so a new kind of source fails to compile here instead
// of silently describing itself as M3U, which is what a portal used to do.
const KIND_LABEL: Record<Playlist['kind'], string> = {
  xtream: 'Xtream Codes',
  m3u: 'M3U',
  stalker: 'Portal'
}

interface Props {
  onAddSource: () => void
}

/** What the update row is showing. */
type UpdateState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'current' }
  | { state: 'found'; version: string; url: string }
  | { state: 'failed'; reason: string }

/**
 * The example the preview is rendered from.
 *
 * A fixed date rather than the current time, so the preview does not change
 * while someone is reading it, and an awkward enough title to show what the
 * sanitiser does.
 */
const PREVIEW = {
  channel: 'Alto Sports 2',
  title: 'The Big Match',
  at: new Date(2026, 0, 31, 20, 45).getTime()
}

export function Settings({ onAddSource }: Props): JSX.Element {
  // Read from the packaged app rather than duplicated in the UI, so a release
  // cannot ship a version number that disagrees with itself.
  const [version, setVersion] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    void invoke('app:version').then(setVersion).catch(() => setVersion(null))
  }, [])

  const { settings, updateSettings, playlists, folders, refreshPlaylists, capabilities } = useAppStore()
  const [newFolder, setNewFolder] = useState('')
  const t = useT()
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [logMessage, setLogMessage] = useState<string | null>(null)
  const [update, setUpdate] = useState<UpdateState>({ state: 'idle' })

  const refreshNow = async (): Promise<void> => {
    setRefreshing(true)
    setError(null)
    try {
      await invoke('sources:refreshNow')
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setRefreshing(false)
    }
  }

  const moveToFolder = async (id: number, folderId: number | null): Promise<void> => {
    setError(null)
    try {
      await invoke('playlists:setFolder', { id, folderId })
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const addFolder = async (): Promise<void> => {
    const name = newFolder.trim()
    if (name === '') return
    setError(null)
    try {
      await invoke('folders:create', name)
      setNewFolder('')
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const renameFolder = async (id: number, current: string): Promise<void> => {
    const name = window.prompt(t('settings.folderRename'), current)
    if (name === null || name.trim() === '' || name.trim() === current) return
    setError(null)
    try {
      await invoke('folders:rename', { id, name })
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  /**
   * Deleting a folder is not deleting what is in it, and the confirmation says
   * so with the actual number. "Delete folder?" on its own invites the reader
   * to assume the worst and keep a folder they do not want, or to click
   * through expecting the worst and be relieved — neither of which is the
   * interface doing its job.
   */
  const deleteFolder = async (id: number): Promise<void> => {
    const count = playlists.filter((playlist) => playlist.folderId === id).length
    if (!window.confirm(t('settings.folderDeleteConfirm', { count }))) return
    setError(null)
    try {
      await invoke('folders:remove', id)
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const sync = async (id: number): Promise<void> => {
    setBusy(id)
    setError(null)
    try {
      await invoke('playlists:sync', id)
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (id: number, name: string): Promise<void> => {
    // Deliberately not a native confirm dialog — those block the renderer.
    if (!window.confirm(`Remove "${name}"? Favorites and history for it are deleted too.`)) return
    setBusy(id)
    try {
      await invoke('playlists:remove', id)
      await refreshPlaylists()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  const saveSource = async (id: number, patch: SourcePatch): Promise<void> => {
    setBusy(id)
    setError(null)
    try {
      await invoke('playlists:update', {
        id,
        patch: {
          // Left out when empty: nothing to store, and not a wish to clear it.
          ...(patch.url.trim() ? { url: patch.url.trim() } : {}),
          ...(patch.username.trim() ? { username: patch.username.trim() } : {}),
          ...(patch.password ? { password: patch.password } : {}),
          ...(patch.macAddress.trim() ? { macAddress: patch.macAddress.trim() } : {}),
          epgUrl: patch.epgUrl.trim() || null,
          epgOffsetMinutes: patch.epgOffsetMinutes,
          // Empty means "use the default", which the main process supplies —
          // storing an empty string would send a blank User-Agent instead.
          userAgent: patch.userAgent.trim() || null,
          referrer: patch.referrer.trim() || null
        }
      })
      await refreshPlaylists()
      setEditing(null)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  const pickFolder = async (key: 'ffmpegPath' | 'recordingsPath' | 'downloadsPath'): Promise<void> => {
    try {
      const updated = await invoke('settings:pickFolder', key)
      if (!updated) return
      useAppStore.setState({ settings: updated })
      if (key === 'ffmpegPath') await useAppStore.getState().refreshCapabilities()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  return (
    <>
      <div className="toolbar">
        <h1 className="toolbar__title">{t('settings.title')}</h1>
      </div>

      <div className="settings-pane">
      <div className="settings">
        {error && (
          <div className="notice notice--error" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}

        <section className="settings__group">
          <h3>{t('settings.sources')}</h3>

          {playlists.map((playlist) => (
            <div key={playlist.id}>
              <div className="plcard" style={{ marginBottom: editing === playlist.id ? 0 : 8 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 99,
                    background: playlist.lastSyncedAt ? 'var(--success)' : 'var(--text-dim)'
                  }}
                />
                <div className="plcard__text">
                  <strong>{playlist.name}</strong>
                  <span>
                    {KIND_LABEL[playlist.kind]} · synced{' '}
                    {formatRelative(playlist.lastSyncedAt)}
                  </span>
                </div>
                {/*
                  Only offered once a folder exists. A picker whose only
                  option is "No folder" is a control that does nothing.
                */}
                {folders.length > 0 && (
                  <select
                    className="input"
                    style={{ width: 150 }}
                    aria-label={`${t('settings.folderOf')}: ${playlist.name}`}
                    value={playlist.folderId ?? ''}
                    onChange={(event) =>
                      void moveToFolder(playlist.id, event.target.value === '' ? null : Number(event.target.value))
                    }
                  >
                    <option value="">{t('settings.folderNone')}</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  className="btn btn--ghost"
                  onClick={() => setEditing(editing === playlist.id ? null : playlist.id)}
                >
                  {editing === playlist.id ? t('common.done') : t('common.edit')}
                </button>
                <button className="btn" onClick={() => void sync(playlist.id)} disabled={busy === playlist.id}>
                  {busy === playlist.id ? <span className="spinner" /> : <IconRefresh size={15} />}
                  {t('common.sync')}
                </button>
                <button
                  className="btn btn--danger"
                  onClick={() => void remove(playlist.id, playlist.name)}
                  disabled={busy === playlist.id}
                  aria-label={`Remove ${playlist.name}`}
                >
                  <IconTrash size={15} />
                </button>
              </div>

              {editing === playlist.id && <AccountPanel playlist={playlist} />}

              {editing === playlist.id && (
                <SourceSettings
                  key={`${playlist.id}:${playlist.url}:${playlist.epgUrl}:${playlist.userAgent}`}
                  playlist={playlist}
                  epgUrl={playlist.epgUrl ?? ''}
                  offset={playlist.epgOffsetMinutes}
                  userAgent={playlist.userAgent ?? ''}
                  referrer={playlist.referrer ?? ''}
                  busy={busy === playlist.id}
                  onSave={(patch) => void saveSource(playlist.id, patch)}
                />
              )}
            </div>
          ))}

          <button className="btn btn--primary" onClick={onAddSource} style={{ marginTop: 6 }}>
            {t('nav.addSource')}
          </button>
        </section>

        <section className="settings__group">
          <h3>{t('settings.sourceFolders')}</h3>

          <p style={{ fontSize: 12, color: 'var(--text-dim)', margin: '0 2px 10px', lineHeight: 1.5 }}>
            {t('settings.foldersBody')}
          </p>

          {folders.map((folder) => {
            const count = playlists.filter((playlist) => playlist.folderId === folder.id).length
            return (
              <div key={folder.id} className="plcard" style={{ marginBottom: 8 }}>
                <div className="plcard__text">
                  <strong>{folder.name}</strong>
                  <span>{count}</span>
                </div>
                <button className="btn btn--ghost" onClick={() => void renameFolder(folder.id, folder.name)}>
                  {t('settings.folderRename')}
                </button>
                <button
                  className="btn btn--danger"
                  onClick={() => void deleteFolder(folder.id)}
                  aria-label={`${t('settings.folderDelete')}: ${folder.name}`}
                >
                  <IconTrash size={15} />
                </button>
              </div>
            )
          })}

          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              value={newFolder}
              placeholder={t('settings.folderNamePlaceholder')}
              aria-label={t('settings.folderNamePlaceholder')}
              onChange={(event) => setNewFolder(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void addFolder()
              }}
            />
            <button className="btn btn--primary" onClick={() => void addFolder()} disabled={newFolder.trim() === ''}>
              {t('settings.folderCreate')}
            </button>
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.connections')}</h3>

          <div className="settings__row">
            <div>
              <strong>{t('settings.frugal')}</strong>
              <span>{t('settings.frugalBody')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.singleConnection}
              onChange={(event) => void updateSettings({ singleConnection: event.target.checked })}
            />
          </div>

          <p style={{ fontSize: 12, color: 'var(--text-dim)', margin: '2px 2px 0', lineHeight: 1.5 }}>
            {t('settings.frugalNote')}
          </p>

          <div className="settings__row">
            <div>
              <strong>{t('settings.failover')}</strong>
              <span>{t('settings.failoverBody')}</span>
            </div>
            <select
              className="input"
              style={{ width: 230 }}
              value={settings.sourceFailover}
              onChange={(event) =>
                void updateSettings({ sourceFailover: event.target.value as FailoverMode })
              }
            >
              <option value="ask">{t('settings.failoverAsk')}</option>
              <option value="confident">{t('settings.failoverConfident')}</option>
              <option value="off">{t('settings.failoverOff')}</option>
            </select>
          </div>

          <p style={{ fontSize: 12, color: 'var(--text-dim)', margin: '2px 2px 0', lineHeight: 1.5 }}>
            {t(
              settings.sourceFailover === 'off'
                ? 'settings.failoverOffNote'
                : settings.sourceFailover === 'confident'
                  ? 'settings.failoverConfidentNote'
                  : 'settings.failoverAskNote'
            )}
          </p>
        </section>

        <section className="settings__group">
          <h3>{t('settings.autoRefresh')}</h3>

          <div className="settings__row">
            <div>
              <strong>{t('settings.refreshEvery')}</strong>
              <span>{t('settings.refreshEveryBody')}</span>
            </div>
            <select
              className="input"
              style={{ width: 130 }}
              value={settings.autoRefreshHours}
              onChange={(event) => void updateSettings({ autoRefreshHours: Number(event.target.value) })}
            >
              {[0, 6, 12, 24, 48, 168].map((hours) => (
                <option key={hours} value={hours}>
                  {hours === 0
                    ? t('common.never')
                    : hours === 168
                      ? t('settings.everyWeek')
                      : t('settings.everyHours', { hours })}
                </option>
              ))}
            </select>
          </div>

          {settings.autoRefreshHours > 0 && (
            <div className="settings__row">
              <div>
                <strong>{t('settings.refreshEpg')}</strong>
                <span>{t('settings.refreshEpgBody')}</span>
              </div>
              <input
                type="checkbox"
                checked={settings.autoRefreshEpg}
                onChange={(event) => void updateSettings({ autoRefreshEpg: event.target.checked })}
              />
            </div>
          )}

          <div className="settings__row" style={{ alignItems: 'flex-start' }}>
            <div>
              <strong>{t('settings.lastRefresh')}</strong>
              <span>{describeRefresh(settings.lastAutoRefresh, t)}</span>
            </div>
            <button className="btn" onClick={() => void refreshNow()} disabled={refreshing}>
              {refreshing ? <span className="spinner" /> : <IconRefresh size={15} />}
              {refreshing ? t('settings.refreshing') : t('settings.refreshNow')}
            </button>
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.appearance')}</h3>

          {/* First in this section on purpose: someone who has landed in a
              language they cannot read needs to find this without reading
              anything else, and each option is written in its own language. */}
          <div className="settings__row">
            <div>
              <strong>{t('settings.language')}</strong>
              <span>{t('settings.languageBody')}</span>
            </div>
            <div className="segmented">
              {LANGUAGES.map((language) => (
                <button
                  key={language.code}
                  aria-pressed={settings.language === language.code}
                  onClick={() => void updateSettings({ language: language.code })}
                  lang={language.code}
                >
                  {language.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.theme')}</strong>
              <span>{t('settings.themeBody')}</span>
            </div>
            <div className="segmented">
              {(['dark', 'light', 'system'] as const).map((theme) => (
                <button
                  key={theme}
                  aria-pressed={settings.theme === theme}
                  onClick={() => void updateSettings({ theme })}
                >
                  {theme === 'dark'
                    ? t('settings.themeDark')
                    : theme === 'light'
                      ? t('settings.themeLight')
                      : t('settings.themeSystem')}
                </button>
              ))}
            </div>
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.uiScale')}</strong>
              <span>{t('settings.uiScaleBody')}</span>
            </div>
            <div className="segmented">
              {([
                ['settings.subtitleSmall', 0.9],
                ['settings.subtitleDefault', 1],
                ['settings.subtitleLarge', 1.15],
                ['settings.subtitleLarger', 1.3]
              ] as const).map(([label, scale]) => (
                <button
                  key={label}
                  aria-pressed={settings.uiScale === scale}
                  onClick={() => void updateSettings({ uiScale: scale })}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.accent')}</strong>
              <span>{t('settings.accentBody')}</span>
            </div>
            <div className="swatches">
              {ACCENTS.map((color) => (
                <button
                  key={color}
                  className="swatch"
                  style={{ background: color }}
                  aria-pressed={settings.accentColor === color}
                  aria-label={t('settings.accentSwatch', { color })}
                  onClick={() => void updateSettings({ accentColor: color })}
                />
              ))}
            </div>
          </div>
        </section>

        <SubtitleAppearance />

        <SubtitleSearchSection />

          <MetadataSection />

        <section className="settings__group">
          <h3>{t('settings.playback')}</h3>

          <div className="settings__row">
            <div>
              <strong>{t('settings.hwAccel')}</strong>
              <span>{t('settings.hwAccelBody')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.hardwareAcceleration}
              onChange={(event) => void updateSettings({ hardwareAcceleration: event.target.checked })}
            />
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.tvNav')}</strong>
              <span>{t('settings.tvNavBody')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.tvNavigation}
              onChange={(event) => void updateSettings({ tvNavigation: event.target.checked })}
            />
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.streamInfo')}</strong>
              <span>{t('settings.streamInfoBody')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.showStreamStats}
              onChange={(event) => void updateSettings({ showStreamStats: event.target.checked })}
            />
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.resumeLast')}</strong>
              <span>{t('settings.resumeLastBody')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.resumeLastChannel}
              onChange={(event) => void updateSettings({ resumeLastChannel: event.target.checked })}
            />
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.languages')}</h3>

          <div className="settings__row">
            <div>
              <strong>{t('settings.preferredAudio')}</strong>
              <span>{t('settings.preferredAudioBody')}</span>
            </div>
            <LanguagePicker
              selected={settings.preferredAudioLanguages}
              onChange={(codes) => void updateSettings({ preferredAudioLanguages: codes })}
            />
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.preferredSubtitles')}</strong>
              <span>{t('settings.preferredSubtitlesBody')}</span>
            </div>
            <LanguagePicker
              selected={settings.preferredSubtitleLanguages}
              onChange={(codes) => void updateSettings({ preferredSubtitleLanguages: codes })}
            />
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.mediaEngine')}</h3>

          <div className="settings__row">
            <div>
              <strong>ffmpeg</strong>
              <span>
                {capabilities?.ffmpeg
                  ? t('settings.ffmpegWorking', { source: capabilities.ffmpegSource })
                  : t('settings.ffmpegMissing')}
              </span>
            </div>
            <span className={`badge ${capabilities?.ffmpeg ? '' : 'badge--live'}`}>
              {capabilities?.ffmpeg ? t('common.ready') : t('settings.missing')}
            </span>
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.ffmpegFolder')}</strong>
              <span>
                {settings.ffmpegPath ?? t('settings.ffmpegFolderBody')}
              </span>
            </div>
            <button className="btn" onClick={() => void pickFolder('ffmpegPath')}>
              {t('settings.choose')}
            </button>
            {settings.ffmpegPath && (
              <button className="btn btn--ghost" onClick={() => void updateSettings({ ffmpegPath: null })}>
                {t('settings.clear')}
              </button>
            )}
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.downloadsFolder')}</h3>

          <div className="settings__row">
            <div>
              <strong>{t('settings.concurrentDownloads')}</strong>
              <span>{t('settings.concurrentDownloadsBody')}</span>
            </div>
            <select
              className="input"
              style={{ width: 80 }}
              value={settings.maxConcurrentDownloads}
              onChange={(event) =>
                void updateSettings({ maxConcurrentDownloads: Number(event.target.value) })
              }
            >
              {[1, 2, 3, 4].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.parental')}</h3>
          <ParentalSection />
        </section>

        <section className="settings__group">
          <h3>{t('settings.backup')}</h3>
          <BackupSection />
        </section>

        <section className="settings__group">
          <h3>{t('settings.keyboard')}</h3>

          <div className="keys">
            {SHORTCUTS.map((shortcut) => (
              <div key={shortcut.keys} className="keys__row">
                <kbd>{shortcut.keys}</kbd>
                <span>{shortcut.action}</span>
              </div>
            ))}
          </div>
          <p style={{ fontSize: 12, color: 'var(--text-dim)', margin: '8px 0 0', display: 'flex', gap: 6, alignItems: 'center' }}>
            <IconKeyboard size={14} />
            {t('settings.shortcutsNote')}
          </p>
        </section>

        <section className="settings__group">
          <h3>{t('settings.folders')}</h3>

          <div className="settings__row">
            <div>
              <strong>{t('settings.recordingsFolder')}</strong>
              <span>{settings.recordingsPath ?? t('settings.notSet')}</span>
            </div>
            <button className="btn" onClick={() => void pickFolder('recordingsPath')}>
              {t('settings.choose')}
            </button>
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.recordingName')}</strong>
              <span>{t('settings.recordingNameBody')}</span>
            </div>
            <input
              className="input"
              style={{ width: 300 }}
              value={settings.recordingTemplate}
              spellCheck={false}
              onChange={(event) => void updateSettings({ recordingTemplate: event.target.value })}
            />
          </div>

          {/*
            A preview, because a filename template is the kind of setting whose
            effect is invisible until a recording has already been named by it
            — and by then the only way to change your mind is to rename files.
            This is the real renderer on a real example, not a mock-up of one.
          */}
          <p
            style={{ fontSize: 12, color: 'var(--text-dim)', margin: '2px 2px 0', lineHeight: 1.6 }}
          >
            {t('settings.recordingNamePreview')}{' '}
            <code style={{ color: 'var(--text)' }}>
              {renderTemplate(settings.recordingTemplate, PREVIEW)}.ts
            </code>
            <br />
            {t('settings.recordingNameTokens')} <code>{TOKENS.map((x) => `{${x}}`).join(' ')}</code>
          </p>

          <div className="settings__row">
            <div>
              <strong>{t('settings.downloadsFolder')}</strong>
              <span>{settings.downloadsPath ?? t('settings.notSet')}</span>
            </div>
            <button className="btn" onClick={() => void pickFolder('downloadsPath')}>
              {t('settings.choose')}
            </button>
          </div>
        </section>

        <section className="settings__group">
          <h3>{t('settings.about')}</h3>

          <div className="settings__row">
            <div>
              <strong>{APP_NAME}</strong>
              <span>
                {t('settings.version', { version: version ?? '…' })} · {t('home.welcomeBody')}
              </span>
            </div>
          </div>

          {/*
            Off until someone says otherwise. The installer's notice promises
            that nothing leaves the machine except the requests the user makes,
            which is a promise about the default, not a ban on the feature —
            so this is opt-in and says exactly what it sends.
          */}
          <div className="settings__row">
            <div>
              <strong>{t('settings.autoUpdate')}</strong>
              <span>{t('settings.autoUpdateBody')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings.autoCheckUpdates === true}
              onChange={(event) => void updateSettings({ autoCheckUpdates: event.target.checked })}
            />
          </div>

          <div className="settings__row">
            <div>
              <strong>{t('settings.updates')}</strong>
              <span>
                {update.state === 'found' ? (
                  <>
                    {t('settings.updateFound', { version: update.version })}{' '}
                    <a href={update.url} target="_blank" rel="noreferrer">
                      {t('settings.updateOpen')}
                    </a>
                  </>
                ) : update.state === 'current' ? (
                  t('settings.updateNone')
                ) : update.state === 'failed' ? (
                  t('settings.updateFailed', { reason: update.reason })
                ) : (
                  t('settings.updatesBody')
                )}
              </span>
            </div>
            <button
              className="btn"
              disabled={update.state === 'checking'}
              onClick={() => {
                setUpdate({ state: 'checking' })
                void invoke('app:checkUpdate')
                  .then((result) =>
                    setUpdate(
                      result.error !== null
                        ? { state: 'failed', reason: result.error }
                        : result.update
                          ? { state: 'found', version: result.update.version, url: result.update.url }
                          : { state: 'current' }
                    )
                  )
                  .catch((error) => setUpdate({ state: 'failed', reason: messageOf(error) }))
              }}
            >
              {update.state === 'checking' ? t('settings.checking') : t('settings.checkUpdates')}
            </button>
          </div>

          {/*
            The log matters more in a packaged build than in development: there
            is no console window, so this is the only way for someone testing
            the application to get at what it recorded. Credentials are
            redacted before anything is written, so the file is safe to send.
          */}
          <div className="settings__row">
            <div>
              <strong>{t('settings.logs')}</strong>
              <span>{logMessage ?? t('settings.logsBody')}</span>
            </div>
            <button
              className="btn"
              onClick={() => {
                void invoke('app:showLogs')
                  .then((path) => setLogMessage(path === null ? t('settings.logsNone') : null))
                  .catch((error) => setLogMessage(messageOf(error)))
              }}
            >
              {t('settings.showLogs')}
            </button>
          </div>

          <DiagnosticsSection />
        </section>
      </div>

      {/*
        Beside the settings rather than above them: the column is 720 pixels
        because that is a readable measure for the prose it carries, which
        leaves the space to its right empty on a wide window. The index reads
        its own entries out of the rendered sections, so adding a section does
        not mean remembering to add it here too.
      */}
      <SettingsIndex />
      </div>
    </>
  )
}

export interface SourcePatch {
  url: string
  username: string
  password: string
  macAddress: string
  epgUrl: string
  epgOffsetMinutes: number
  userAgent: string
  referrer: string
}

interface SourceSettingsProps {
  playlist: Playlist
  epgUrl: string
  /** Minutes, as stored. Named apart from the patch field it becomes. */
  offset: number
  userAgent: string
  referrer: string
  busy: boolean
  onSave: (patch: SourcePatch) => void
}

/**
 * Per-source settings.
 *
 * The guide offset exists because a large share of providers publish XMLTV
 * stamps in the wrong timezone, which shows up as a guide that is correct but
 * shifted by a whole number of hours. The User-Agent is here because panels
 * routinely refuse ffmpeg's own `Lavf/…` and serve the identical URL happily to
 * something that looks like a set-top box — the app sends a VLC string by
 * default, and this is the escape hatch when a provider wants a different one.
 */
function SourceSettings({
  playlist,
  epgUrl,
  offset,
  userAgent,
  referrer,
  busy,
  onSave
}: SourceSettingsProps): JSX.Element {
  const isXtream = playlist.kind === 'xtream'
  const [address, setAddress] = useState(playlist.url)
  const [username, setUsername] = useState(playlist.username ?? '')
  const [password, setPassword] = useState('')
  const [mac, setMac] = useState(playlist.macAddress ?? '')
  const [url, setUrl] = useState(epgUrl)
  const [minutes, setMinutes] = useState(offset)
  const [agent, setAgent] = useState(userAgent)
  const [refer, setRefer] = useState(referrer)
  const t = useT()

  return (
    <div
      className="plcard"
      style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12, borderTop: 'none', marginBottom: 8 }}
    >
      {/* A playlist opened from a file has no address to change. */}
      {!playlist.filePath && (
        <div className="field">
          <label className="field__label" htmlFor={`address-${playlist.id}`}>
            {t(
              isXtream ? 'source.serverUrl' : playlist.kind === 'stalker' ? 'source.portalUrl' : 'source.playlistUrl'
            )}
          </label>
          <input
            id={`address-${playlist.id}`}
            className="input"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            spellCheck={false}
          />
          <span className="field__hint">{t(playlist.kind === 'm3u' ? 'settings.addressBodyList' : 'settings.addressBody')}</span>
        </div>
      )}

      {isXtream && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field">
            <label className="field__label" htmlFor={`username-${playlist.id}`}>
              {t('settings.username')}
            </label>
            <input
              id={`username-${playlist.id}`}
              className="input"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`password-${playlist.id}`}>
              {t('source.password')}
            </label>
            <input
              id={`password-${playlist.id}`}
              className="input"
              type="password"
              placeholder={t('settings.passwordUnchanged')}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
      )}

      {playlist.kind === 'stalker' && (
        <div className="field">
          <label className="field__label" htmlFor={`mac-${playlist.id}`}>
            {t('source.macAddress')}
          </label>
          <input
            id={`mac-${playlist.id}`}
            className="input"
            value={mac}
            onChange={(event) => setMac(event.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
      )}

      <div className="field">
        <label className="field__label">{t('settings.xmltvUrl')}</label>
        <input
          className="input"
          placeholder={isXtream ? t('settings.xmltvUrlHint') : 'http://example.com/xmltv.xml.gz'}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          spellCheck={false}
        />
        <span className="field__hint">{t('settings.xmltvBody')}</span>
      </div>

      <div className="field">
        <label className="field__label">{t('settings.epgOffset')}</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            className="input"
            style={{ width: 110 }}
            type="number"
            step={30}
            value={minutes}
            onChange={(event) => setMinutes(Number(event.target.value) || 0)}
          />
          <span className="field__hint" style={{ flex: 1 }}>
            {t('settings.epgOffsetBody')}
          </span>
        </div>
      </div>

      <div className="field">
        <label className="field__label">{t('settings.userAgent')}</label>
        <input
          className="input"
          placeholder="VLC/3.0.20 LibVLC/3.0.20 (default)"
          value={agent}
          onChange={(event) => setAgent(event.target.value)}
          spellCheck={false}
        />
        <span className="field__hint">{t('settings.userAgentBody')}</span>
      </div>

      <div className="field">
        <label className="field__label">{t('settings.referrer')}</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            className="input"
            placeholder={t('settings.referrerHint')}
            value={refer}
            onChange={(event) => setRefer(event.target.value)}
            spellCheck={false}
          />
          <button
            className="btn btn--primary"
            onClick={() =>
              onSave({
                url: playlist.filePath ? '' : address,
                username,
                password,
                macAddress: mac,
                epgUrl: url,
                epgOffsetMinutes: minutes,
                userAgent: agent,
                referrer: refer
              })
            }
            disabled={busy}
          >
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * A one-line account of the last unattended refresh.
 *
 * The point is to make a silent background job auditable: if it has been
 * failing for a week, this is where that becomes visible.
 */
function describeRefresh(
  report: AutoRefreshReport | null,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  if (!report) return t('settings.refreshNeverRan')

  const failed = report.sources.filter((source) => source.error !== null)
  const added = report.sources.reduce((sum, source) => sum + (source.added ?? 0), 0)
  const removed = report.sources.reduce((sum, source) => sum + (source.removed ?? 0), 0)

  const when = formatRelative(report.at)

  if (failed.length === report.sources.length && failed.length > 0) {
    return t('settings.refreshFailed', { when, error: failed[0]!.error ?? '' })
  }

  const parts = [`${when}`]
  parts.push(
    added === 0 && removed === 0
      ? t('settings.refreshNoChange')
      : t('settings.refreshChanged', { added, removed })
  )
  if (report.programmes !== null) {
    parts.push(t('settings.refreshProgrammes', { count: report.programmes.toLocaleString() }))
  }
  if (report.epgError) parts.push(t('settings.refreshGuideFailed', { error: report.epgError }))
  if (failed.length > 0) parts.push(t('settings.refreshSourcesFailed', { count: failed.length }))

  return parts.join(' · ')
}

/** Codes offered in Settings. The player understands far more than these. */
const LANGUAGE_CHOICES: { code: string; name: string }[] = [
  { code: 'eng', name: 'English' },
  { code: 'ger', name: 'German' },
  { code: 'tur', name: 'Turkish' },
  { code: 'fre', name: 'French' },
  { code: 'spa', name: 'Spanish' },
  { code: 'ita', name: 'Italian' },
  { code: 'ara', name: 'Arabic' },
  { code: 'rus', name: 'Russian' },
  { code: 'dut', name: 'Dutch' },
  { code: 'por', name: 'Portuguese' }
]

interface LanguagePickerProps {
  selected: string[]
  onChange: (codes: string[]) => void
}

/**
 * Order matters — the first match wins when a title carries several of the
 * chosen languages — so a click appends rather than inserting, and the chosen
 * ones are listed in priority order with their rank shown.
 */
function LanguagePicker({ selected, onChange }: LanguagePickerProps): JSX.Element {
  const toggle = (code: string): void => {
    onChange(selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code])
  }

  return (
    <div className="langpicker">
      {LANGUAGE_CHOICES.map((choice) => {
        const rank = selected.indexOf(choice.code)
        return (
          <button
            key={choice.code}
            className={`langchip ${rank >= 0 ? 'langchip--on' : ''}`}
            aria-pressed={rank >= 0}
            onClick={() => toggle(choice.code)}
          >
            {rank >= 0 && <span className="langchip__rank">{rank + 1}</span>}
            {choice.name}
          </button>
        )
      })}
    </div>
  )
}
