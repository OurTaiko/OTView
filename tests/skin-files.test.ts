import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipPictures, type Clip } from '../src/engine/clip'
import { clips, comboVoice, pictures, secondPictures, skinFiles } from '../src/engine/skin-files'

const skin = resolve(__dirname, '../skin')
const walk = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(folder, entry.name)) : [relative(skin, join(folder, entry.name)).replaceAll('\\', '/')],
  )
const baked = clips.map((name) => JSON.parse(readFileSync(join(skin, 'Clips', `${name}.json`), 'utf8')) as Clip)
const read = [...skinFiles(), ...baked.flatMap(clipPictures).map((name) => `Graphics/game/${name}`)]

describe("the skin folder", () => {
  it('has every file the player reads', () => {
    expect(read.filter((file) => !existsSync(join(skin, file)))).toEqual([])
  })

  it('has nothing the player does not read', () => {
    const wanted = new Set([...read, 'README.md', 'SOURCE'])
    expect(walk(skin).filter((file) => !wanted.has(file))).toEqual([])
  })

  it("has 2P's own pictures and voices apart from those one lane is drawn and heard with", () => {
    expect(secondPictures.filter((name) => !name.includes('2p'))).toEqual([])
    expect(pictures.filter((name) => name.includes('2p') || secondPictures.includes(name))).toEqual([])
    for (const combo of [50, 100, 5000]) {
      const [one, two] = [comboVoice(combo), comboVoice(combo, 2)]
      expect(two).not.toEqual(one)
      expect([one, two].map((name) => read.includes(`Sounds/${name}`))).toEqual([true, true])
    }
    expect([comboVoice(51), comboVoice(51, 2)]).toEqual([null, null])
  })

  it('has the clips as the game has them: an ending for each crown, a frame every 60th of a second', () => {
    expect(baked.map((clip) => [clip.name, clip.frames, clip.layers.length])).toEqual([
      ['EndingFail', 181, 26],
      ['EndingClear', 181, 26],
      ['EndingFullCombo', 326, 26],
      ['EndingDonderful', 326, 26],
      ['PlayScoreRank', 162, 1],
    ])
  })
})
