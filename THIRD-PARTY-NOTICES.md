# Third-party notices

LiberCast's own source code is under the MIT licence (see `LICENSE`). The
installer also carries other people's software, some of it under different
terms. This file lists what ships and what those terms require.

## ffmpeg and ffprobe — GNU General Public License v3 or later

LiberCast cannot play most IPTV streams without ffmpeg: the browser engine it
is built on cannot demux MPEG-TS, so every stream is remuxed on the way
through. ffmpeg also does the recording and the downloads.

The binaries are built by [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds)
and fetched by `tools/fetch-ffmpeg.mjs`, which names one build and refuses
anything whose checksum differs. They are under the GNU GPL, version 3 or later.

This matters when you hand the installer to someone else. Distributing a
GPL-3 binary is allowed, and it does not change LiberCast's own licence, but it
does put two obligations on whoever distributes it:

1. **The licence text must accompany the distribution.** It does: the full GPL
   is installed as `licenses/ffmpeg-GPL-3.0.txt`, and which build this is, with
   links to its source and build scripts, is in `resources/ffmpeg/BUILD.txt`.
2. **The corresponding source must be available.** ffmpeg's source for any
   version is at <https://ffmpeg.org/download.html> and
   <https://git.ffmpeg.org/ffmpeg.git>; the exact revision and the scripts that
   built it are linked from `BUILD.txt`. Anyone
   who received a LiberCast installer from the author can also request that
   source from the author directly.

If you would rather distribute nothing under the GPL, remove the `extraResources`
entries from `electron-builder.yml` and the check in `tools/after-pack.cjs`.
LiberCast then uses the `ffmpeg` and `ffprobe` it finds on the system `PATH`.

## Everything else

All MIT licensed, and all either the framework LiberCast is built on or a
library it calls:

| Package | Licence | What it does here |
| --- | --- | --- |
| Electron | MIT | The application shell and the browser engine that draws the window. |
| React | MIT | The interface. |
| better-sqlite3 | MIT | The local database holding channels, guide data and settings. |
| zustand | MIT | Interface state. |
| electron-vite, electron-builder, esbuild, TypeScript, Vite | MIT | Build tools. Not shipped in the installer. |

Electron itself bundles Chromium and Node.js, which carry their own notices —
Chromium's are in `LICENSES.chromium.html` in the installation folder, put
there by Electron.

## Fonts and artwork

The interface uses fonts already present on Windows (Segoe UI and its
variants) and does not ship any font files. The LiberCast mark, wordmark and
icons in `resources/` were drawn for this project and are covered by
`LICENSE` along with the rest of it.
