// Where `tjaparser` is: the submodule's sources, compiled with this repository's own.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const src = resolve(fileURLToPath(new URL('.', import.meta.url)), '../external/TJAParser-TypeScript/src')

export const tjaparser = [
  { find: /^tjaparser$/, replacement: `${src}/index.ts` },
  { find: /^tjaparser\/(\w+)$/, replacement: `${src}/$1.ts` },
]
