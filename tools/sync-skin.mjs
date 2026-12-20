#!/usr/bin/env node
// Copies the part of the game's skin the player reads into this repository's `skin` folder, by
// the list in src/engine/skin-files.ts, and takes away what is no longer on it:
//
//   node tools/sync-skin.mjs [the skin's folder]
//
// The skin's folder is the game checkout's Assets/OurTaiko/DefaultSkin beside this repository
// unless one is given (or OURTAIKO_GAME names another game checkout). skin/SOURCE says which
// commit of the skin the files are from.
//
// The game's clips the list names (its Generated/Clips/*.anim, beside the skin's folder) are baked
// into `Clips/<name>.json` (src/engine/clip.ts reads them), and the pictures they show come along.
// Those pictures, and the score rank's icons, are stored by the game without compression; they
// are deflated again here, which changes no pixel.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { clips, rankIcons, skinFiles } from '../src/engine/skin-files.ts'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const from = resolve(process.argv[2] ?? join(here, process.env.OURTAIKO_GAME ?? '../OurTaikoPlay', 'Assets/OurTaiko/DefaultSkin'))
const to = join(here, 'skin')
const clipFolder = join(from, '../Generated/Clips')

// Unity's references: a picture's guid (its .meta) to its path under Graphics/game.
const walkFrom = (folder) =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walkFrom(join(folder, entry.name)) : [join(folder, entry.name)]))
const pictureOf = new Map()
const game = join(from, 'Graphics/game')
for (const meta of walkFrom(game).filter((file) => file.endsWith('.png.meta'))) {
  const guid = /guid: ([0-9a-f]+)/.exec(readFileSync(meta, 'utf8'))?.[1]
  if (guid) pictureOf.set(guid, relative(game, meta.slice(0, -5)))
}

/**
 * A clip's curves at 60 frames a second, as clip.ts has them. Every curve of the game's clips is
 * stepped (constant tangents), so the keys are kept as they are.
 */
function bake(name) {
  const text = readFileSync(join(clipFolder, `${name}.anim`), 'utf8')
  const rate = Number(/m_SampleRate: ([\d.]+)/.exec(text)[1])
  const stop = Number(/m_StopTime: ([\d.]+)/.exec(text)[1])
  const frameOf = (time) => Math.round(Number(time) * rate)
  const section = (start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)))
  const entries = (part) => part.split(/\n  - serializedVersion: 2\n/).slice(1)
  const field = { 'm_AnchoredPosition.x': 'x', 'm_AnchoredPosition.y': 'y', 'm_SizeDelta.x': 'w', 'm_SizeDelta.y': 'h', 'm_Pivot.x': 'px', 'm_Pivot.y': 'py', 'm_LocalScale.x': 'sx', 'm_LocalScale.y': 'sy', 'localEulerAnglesRaw.z': 'r', 'm_Color.a': 'a', m_Alpha: 'a', m_Enabled: 'on' }
  const layers = new Map()
  const layer = (path) => layers.get(path) ?? layers.set(path, { path }).get(path)
  for (const entry of entries(section('m_EditorCurves:', 'm_EulerEditorCurves:'))) {
    const attribute = /\n    attribute: (.*)/.exec(entry)[1]
    const path = /\n    path: (.*)/.exec(entry)[1]
    const key = field[attribute]
    if (!key) throw new Error(`${name}: ${path} has a curve for ${attribute}`)
    if (/(?:in|out)Slope: (?!Infinity)/.test(entry)) throw new Error(`${name}: ${path} ${attribute} is not stepped`)
    const keys = [...entry.matchAll(/time: ([-\d.e]+)\n\s+value: ([-\d.e]+)/g)].map(([, time, value]) => [frameOf(time), Number(value)])
    layer(path)[key] = keys.filter((k, i) => i === 0 || k[1] !== keys[i - 1][1])
  }
  for (const entry of entries(section('m_PPtrCurves:', 'm_SampleRate:'))) {
    const attribute = /\n    attribute: (.*)/.exec(entry)[1]
    const path = /\n    path: (.*)/.exec(entry)[1]
    const keys = [...entry.matchAll(/- time: ([-\d.e]+)\n\s+value: \{fileID: (\d+)(?:, guid: ([0-9a-f]+))?/g)]
    if (attribute === 'm_Sprite') {
      layer(path).sprite = keys.map(([, time, id, guid]) => {
        if (id === '0') return [frameOf(time), null]
        const picture = pictureOf.get(guid)
        if (!picture) throw new Error(`${name}: ${path} shows ${guid}, which is not in ${game}`)
        return [frameOf(time), picture]
      })
    } else if (attribute === 'm_Material') {
      // The one material the game's clips set is UI Additive.
      layer(path).add = keys.map(([, time, id]) => [frameOf(time), id === '0' ? 0 : 1])
    } else throw new Error(`${name}: ${path} has a reference curve for ${attribute}`)
  }
  const order = (path) => Number(/\d+$/.exec(path)?.[0] ?? 0)
  return { name, frames: Math.round(stop * rate) + 1, layers: [...layers.values()].sort((a, b) => order(a.path) - order(b.path)) }
}

const baked = clips.map(bake)
const shown = [...new Set(baked.flatMap((clip) => clip.layers.flatMap((layer) => (layer.sprite ?? []).map(([, sprite]) => sprite).filter(Boolean))))]
const squeezed = new Set([...shown, ...rankIcons].map((name) => `Graphics/game/${name}`))
const wanted = [...skinFiles().filter((file) => !file.startsWith('Clips/')), ...shown.map((name) => `Graphics/game/${name}`)]

/** A PNG with its image data deflated as tightly as zlib goes; every other chunk as it was. */
function squeeze(bytes) {
  const chunks = []
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at)
    chunks.push([bytes.toString('latin1', at + 4, at + 8), bytes.subarray(at + 8, at + 8 + length)])
    at += 12 + length
  }
  const image = deflateSync(inflateSync(Buffer.concat(chunks.filter(([type]) => type === 'IDAT').map(([, data]) => data))), { level: 9, memLevel: 9 })
  const out = [bytes.subarray(0, 8)]
  let written = false
  for (const [type, data] of chunks) {
    if (type === 'IDAT' && written) continue
    const body = type === 'IDAT' ? image : data
    written ||= type === 'IDAT'
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length)
    head.write(type, 4, 'latin1')
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])))
    out.push(head, body, tail)
  }
  const smaller = Buffer.concat(out)
  return smaller.length < bytes.length ? smaller : bytes
}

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
const written = [...wanted, ...baked.map((clip) => `Clips/${clip.name}.json`)]
if (existsSync(to)) {
  for (const file of walk(to)) if (!kept.has(file) && !written.includes(file)) rmSync(join(to, file))
}
let bytes = 0
for (const file of wanted) {
  mkdirSync(dirname(join(to, file)), { recursive: true })
  if (squeezed.has(file)) writeFileSync(join(to, file), squeeze(readFileSync(join(from, file))))
  else copyFileSync(join(from, file), join(to, file))
  bytes += statSync(join(to, file)).size
}
mkdirSync(join(to, 'Clips'), { recursive: true })
for (const clip of baked) {
  // One layer a line: small, and a change to one layer is a change to one line.
  const text = `{"name":${JSON.stringify(clip.name)},"frames":${clip.frames},"layers":[\n${clip.layers.map((layer) => JSON.stringify(layer)).join(',\n')}\n]}\n`
  writeFileSync(join(to, 'Clips', `${clip.name}.json`), text)
  bytes += text.length
}

// The skin is a repository of its own (a submodule of the game's); the clips are the game's.
const commitOf = (folder, files) => {
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim()
  try {
    const changed = git('status', '--porcelain', '--', ...files) !== ''
    return `${git('rev-parse', 'HEAD')}${changed ? ' (with changes not committed there)' : ''}`
  } catch {
    return 'unknown' // not a git checkout
  }
}
const source = commitOf(from, wanted)
const clipSource = commitOf(clipFolder, clips.map((name) => `${name}.anim`))
writeFileSync(join(to, 'SOURCE'), `${source}\nclips: ${clipSource}\n`)
console.log(`${written.length} files, ${(bytes / 1e6).toFixed(1)} MB, from ${source}`)
