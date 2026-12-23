/**
 * The real main process with two channels in it, for `verify-reopen`.
 *
 * What is being tested is a conversation between the player and the main
 * process about a stream that failed, so neither half can be a stand-in.
 */
import { app } from 'electron'
import { registerIpcHandlers } from '@main/ipc'
import { getDb } from '@main/db'
import { createPlaylist, markSynced } from '@main/db/repo/playlists'
import { importCatalog } from '@main/db/repo/import'

export function start(userDataDir: string, channels: { name: string; url: string }[]): void {
  app.setPath('userData', userDataDir)
  getDb()

  const list = createPlaylist({ name: 'Only list', kind: 'm3u', url: 'http://list.invalid/pl.m3u' })
  importCatalog(
    list.id,
    'live',
    [{ externalId: 'cat', name: 'Sport' }],
    channels.map((channel, i) => ({
      externalId: String(i),
      name: channel.name,
      categoryExternalId: 'cat',
      number: i + 1,
      logoUrl: null,
      epgChannelId: null,
      streamUrl: channel.url,
      containerExtension: 'ts',
      isAdult: false
    }))
  )
  markSynced(list.id)
  registerIpcHandlers()
}
