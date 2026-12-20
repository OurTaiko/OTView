#!/usr/bin/env node
// Copies the part of the game's skin the player reads into this repository's `skin` folder, by
// the list in src/engine/skin-files.ts, and takes away what is no longer on it:
//
//   node tools/sync-skin.mjs [the skin's folder]
//
// The skin's folder is the game checkout's Assets/OurTaiko/DefaultSkin beside this repository
// unless one is given (or OURTAIKO_GAME names another game checkout). skin/SOURCE says which
// commit of the skin the files are from.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { skinFiles } from '../src/engine/skin-files.ts'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const from = resolve(process.argv[2] ?? join(here, process.env.OURTAIKO_GAME ?? '../OurTaikoPlay', 'Assets/OurTaiko/DefaultSkin'))
const to = join(here, 'skin')
const wanted = skinFiles()

const missing = wanted.filter((file) => !existsSync(join(from, file)))
if (missing.length) {
  console.error(`not in ${from}:\n  ${missing.join('\n  ')}`)
  process.exit(1)
}

const kept = new Set(['SOURCE', 'README.md'])
const walk = (folder) =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(folder, entry.name)) : [relative(to, join(folder, entry.name))],
  )
if (existsSync(to)) {
  for (const file of walk(to)) if (!kept.has(file) && !wanted.includes(file)) rmSync(join(to, file))
}
let bytes = 0
for (const file of wanted) {
  mkdirSync(dirname(join(to, file)), { recursive: true })
  copyFileSync(join(from, file), join(to, file))
  bytes += statSync(join(to, file)).size
}

const git = (...args) => execFileSync('git', ['-C', from, ...args], { encoding: 'utf8' }).trim()
let source = 'unknown'
try {
  const changed = git('status', '--porcelain', '--', ...wanted) !== ''
  source = `${git('rev-parse', 'HEAD')}${changed ? ' (with changes not committed there)' : ''}`
} catch {
  // not a git checkout
}
writeFileSync(join(to, 'SOURCE'), `${source}\n`)
console.log(`${wanted.length} files, ${(bytes / 1e6).toFixed(1)} MB, from ${source}`)
