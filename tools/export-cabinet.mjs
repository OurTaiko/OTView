#!/usr/bin/env node
// Writes what the game takes of the cabinet from the sources that draw it here (src/hands):
//
//   pnpm export:cabinet [folder] [--shots]
//
// into reference/out/cabinet unless another folder is given; hands/README.md says what the files
// are. With --shots also pictures of the models beside the cabinet they are of. Needs Chrome or
// Edge (or any browser: it says which address to open), as the cabinet's pictures are drawn on canvases.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { keeper, show } from './browser.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const shots = args.includes('--shots')
const out = resolve(args.find((arg) => !arg.startsWith('--')) ?? join(root, 'reference/out/cabinet'))
mkdirSync(out, { recursive: true })

const save = (name, data) => {
  writeFileSync(join(out, name), data)
  console.log(`${name}: ${(data.length / 1024).toFixed(0)} KB`)
}

/** JSON with a line for each sample and what else is small enough for one. */
function lines(value, indent = '') {
  const flat = JSON.stringify(value)
  if (typeof value !== 'object' || value === null || flat.length < 160 || (indent && 'time' in value)) return flat
  const deeper = `${indent}  `
  const inside = Array.isArray(value) ? value.map((each) => lines(each, deeper)) : Object.entries(value).map(([key, each]) => `${JSON.stringify(key)}: ${lines(each, deeper)}`)
  const [open, close] = Array.isArray(value) ? '[]' : '{}'
  return `${open}\n${deeper}${inside.join(`,\n${deeper}`)}\n${indent}${close}`
}

const { plugin, done } = keeper(out)
const server = await createServer({ root, configFile: false, plugins: [plugin], logLevel: 'warn', optimizeDeps: { noDiscovery: true }, server: { host: '127.0.0.1', port: 0, hmr: false } })
try {
  const player = readFileSync(join(root, 'hands/player.glb'))
  const { drumData } = await server.ssrLoadModule('/tools/cabinet/drum-data.ts')
  save('drum.json', `${lines(await drumData(player))}\n`)
  const { drumPoses } = await server.ssrLoadModule('/tools/cabinet/drum-poses.ts')
  save('drum-poses.json', `${lines(await drumPoses(player))}\n`)
  await server.listen()
  const { port } = server.httpServer.address()
  const { said, error } = await show(`http://127.0.0.1:${port}/tools/cabinet/index.html${shots ? '?shots' : ''}`, done)
  if (error) throw new Error(error)
  console.log(said.join('\n'))
} finally {
  await server.close()
}
