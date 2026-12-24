#!/usr/bin/env node
// Writes what the game takes of the cabinet from the sources that draw it here (src/hands):
//
//   pnpm export:cabinet [folder]
//
// into reference/out/cabinet unless another folder is given; README.md says what the files are.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.argv[2] ?? join(root, 'reference/out/cabinet'))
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

const server = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'warn', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false } })
try {
  const player = readFileSync(join(root, 'hands/player.glb'))
  const { drumData } = await server.ssrLoadModule('/tools/cabinet/drum-data.ts')
  save('drum.json', `${lines(await drumData(player))}\n`)
  const { drumPoses } = await server.ssrLoadModule('/tools/cabinet/drum-poses.ts')
  save('drum-poses.json', `${lines(await drumPoses(player))}\n`)
} finally {
  await server.close()
}
