LiberCast 0.9.0-beta.12 is a security update. It also sorts M3U playlists into
channels, films and series, and re-encodes on the graphics card.

**Please update.** Earlier versions contain an outdated Electron and, on
Windows, an outdated ffmpeg and ffprobe, all with known security problems.

## Security

- **Electron 44.13.3 and ffmpeg 8.1.** ffmpeg and ffprobe now come from the same
  recent build, and its checksum is verified before it goes into the installer.
- **A backup without passwords no longer contains any.** Addresses of M3U lists
  and guides that include a login, and the MAC addresses of portals, used to be
  written into it in readable form. If you shared such a backup, ask your
  provider for a new login.
- **The log no longer shows the login of an M3U list.** One common form of
  address was not masked. If you shared a log from an earlier version, check it.
- The part of LiberCast that decodes video now runs in Chromium's sandbox.
- Folders, including the one ffmpeg is started from, can only be set in the
  folder dialog.
- An unused copy of the database from before the app was renamed is removed.

## Improved

- **Films and series in an M3U list now appear under Movies and Series**, not
  under Live TV. Episodes are grouped into shows and seasons, and remember where
  you stopped. Sync the source once to sort a list you already have.
- **Channels that have to be re-encoded use the graphics card**, if there is a
  suitable one from NVIDIA, AMD or Intel. Otherwise the processor does it, as
  before. Switching off hardware acceleration in Settings switches this off too.
- **LiberCast no longer freezes during the sync of a very large list**, and the
  sync is faster.
- **The address, user name and password of a source can be changed** in Settings.
  Favourites from Xtream and portal sources stay.
- ffmpeg no longer has to be installed separately on Linux.

## Fixed

- **Names with a comma in an M3U list are read correctly.** The first part used
  to be cut off, and the entry lost its category.
- The small player in the corner shows only the picture. The statistics and the
  controls used to cover most of it.
- A recording that was stopped early shows the time it really ended.
- When a channel sends no data and nothing else is playing, the message no longer
  asks you to close something.
- One broken character in a guide no longer cancels the whole guide refresh.

## Good to know

- Favourite films stay favourites, and locked categories stay locked. A single
  episode marked as a favourite is not kept, because the show takes its place.

---

Windows, Linux AppImage and .deb. The files are not signed, so Windows will show
a SmartScreen warning.

Checksums are in `SHA256SUMS.txt`.
