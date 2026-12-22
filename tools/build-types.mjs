// Writes the package's types into lib/types (part of `pnpm build:lib`). The parser is compiled
// into the package, so whoever uses the package has no `tjaparser` to look its types up in: they
// are written beside the player's, and the player's name them by where they are.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const types = join(here, 'lib/types')
const parser = join(types, 'tjaparser')
const compiler = createRequire(import.meta.url).resolve('typescript/package.json')
const tsc = (...options) => execFileSync(process.execPath, [join(dirname(compiler), 'bin/tsc'), ...options], { cwd: here, stdio: 'inherit' })

rmSync(types, { recursive: true, force: true })
tsc('-p', 'external/TJAParser-TypeScript/tsconfig.build.json', '--emitDeclarationOnly', '--outDir', parser)
tsc('-p', 'tsconfig.lib.json') // reads the parser's types just written
for (const name of readdirSync(types, { recursive: true })) {
  const file = join(types, name)
  if (!name.endsWith('.d.ts') || file.startsWith(parser + sep)) continue
  const path = relative(dirname(file), parser).split(sep).join('/')
  const to = path.startsWith('.') ? path : `./${path}`
  const text = readFileSync(file, 'utf8')
  const written = text.replace(/(['"])tjaparser(?:\/(\w+))?\1/g, (_, quote, module) => `${quote}${to}/${module ?? 'index'}${quote}`)
  if (written !== text) writeFileSync(file, written)
}
