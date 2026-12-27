#!/usr/bin/env node
/** Bundles the screenshot tool and runs it under Electron, like tools/walkthrough. */
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const require_ = createRequire(import.meta.url)
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const outDir = join(root, 'node_modules/.cache/libercast-screenshots')
mkdirSync(outDir, { recursive: true })

const bundle = join(outDir, 'shoot.cjs')
await build({
  entryPoints: [join(root, 'tools/screenshots/shoot.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  alias: { '@main': join(root, 'src/main'), '@shared': join(root, 'src/shared') },
  external: ['electron', 'better-sqlite3'],
  logLevel: 'error'
})

/*
 * It is evening in the pictures, whenever they are taken: the time zone is the
 * one where it is eight o'clock now. The sign is the wrong way round in these
 * names, by an old convention.
 */
let ahead = 20 - new Date().getUTCHours()
if (ahead > 12) ahead -= 24
const TZ = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`

const result = spawnSync(require_('electron'), ['--no-sandbox', '--disable-gpu', bundle], {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, TZ }
})
process.exit(result.status ?? 1)
