import { existsSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { skinFiles } from '../src/engine/skin-files'

const skin = resolve(__dirname, '../skin')
const walk = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(folder, entry.name)) : [relative(skin, join(folder, entry.name))],
  )

describe("the skin folder", () => {
  it('has every file the player reads', () => {
    expect(skinFiles().filter((file) => !existsSync(join(skin, file)))).toEqual([])
  })

  it('has nothing the player does not read', () => {
    const wanted = new Set([...skinFiles(), 'README.md', 'SOURCE'])
    expect(walk(skin).filter((file) => !wanted.has(file))).toEqual([])
  })
})
