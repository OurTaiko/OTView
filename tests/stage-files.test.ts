import { describe, expect, it, vi } from 'vitest'
import { Troupe } from '../src/engine/backdrop'
import { Downloads } from '../src/engine/downloads'
import { folderStage, publishedStage } from '../src/engine/stage-files'

const text = (value: string) => new TextEncoder().encode(value)
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** A fetch over a table of addresses; what it was asked for is kept. */
function served(files: Record<string, Uint8Array<ArrayBuffer> | string>) {
  const asked: string[] = []
  const get = async (url: string) => {
    asked.push(url)
    const body = files[url]
    return body === undefined ? new Response(null, { status: 404, statusText: 'Not Found' }) : new Response(body)
  }
  return { asked, get: new Downloads(get).get }
}

async function index(entries: Record<string, [string, Uint8Array<ArrayBuffer>]>, version = 1): Promise<string> {
  const files = await Promise.all(
    Object.entries(entries).map(async ([name, [file, bytes]]) => ({ name, file, size: bytes.length, sha256: await sha256(bytes) })),
  )
  return JSON.stringify({ version, files })
}

describe('the stage files of a folder', () => {
  it('reads <part>/<name>.otanim under the folder', async () => {
    const { asked, get } = served({ 'https://a/stage/header/common_0.otanim': text('header') })
    const stage = folderStage('https://a/stage/', get)
    expect(await stage('header/common_0')).toEqual(text('header'))
    expect(asked).toEqual(['https://a/stage/header/common_0.otanim'])
    await expect(stage('scene/common_0')).rejects.toThrow('404')
  })
})

describe('the published stage files', () => {
  const header = text('the header')

  it('reads the file the index names, and the index once', async () => {
    const { asked, get } = served({
      'https://a/stage/otanim/index.json': await index({ 'header/common_0': ['header/common_0.0123456789abcdef.otanim', header] }),
      'https://a/stage/otanim/header/common_0.0123456789abcdef.otanim': header,
    })
    const stage = publishedStage(['https://a/'], get)
    expect(await stage('header/common_0')).toEqual(header)
    expect(await stage('header/common_0')).toEqual(header)
    expect(asked.filter((url) => url.endsWith('index.json'))).toHaveLength(1)
    await expect(stage('header/miku')).rejects.toThrow('not among the published')
  })

  it('goes on to the next root for an index or a file the first does not have', async () => {
    const list = await index({ 'header/common_0': ['header/common_0.aa.otanim', header] })
    const none = publishedStage(['https://mirror/', 'https://root/'], served({ 'https://root/stage/otanim/index.json': list, 'https://root/stage/otanim/header/common_0.aa.otanim': header }).get)
    expect(await none('header/common_0')).toEqual(header)
    const half = publishedStage(['https://mirror/', 'https://root/'], served({ 'https://mirror/stage/otanim/index.json': list, 'https://root/stage/otanim/header/common_0.aa.otanim': header }).get)
    expect(await half('header/common_0')).toEqual(header)
  })

  it('passes over a file that is not the one the index names', async () => {
    const list = await index({ 'header/common_0': ['header/common_0.aa.otanim', header] })
    const other = text('the HEADER') // the same size, other bytes
    const mended = publishedStage(
      ['https://mirror/', 'https://root/'],
      served({ 'https://mirror/stage/otanim/index.json': list, 'https://mirror/stage/otanim/header/common_0.aa.otanim': other, 'https://root/stage/otanim/header/common_0.aa.otanim': header }).get,
    )
    expect(await mended('header/common_0')).toEqual(header)
    const wrong = publishedStage(['https://a/'], served({ 'https://a/stage/otanim/index.json': list, 'https://a/stage/otanim/header/common_0.aa.otanim': other }).get)
    await expect(wrong('header/common_0')).rejects.toThrow('not the file it should be')
    const short = publishedStage(['https://a/'], served({ 'https://a/stage/otanim/index.json': list, 'https://a/stage/otanim/header/common_0.aa.otanim': text('short') }).get)
    await expect(short('header/common_0')).rejects.toThrow('bytes, not')
  })

  it('does not use an index of another version, or a file outside the root', async () => {
    const later = publishedStage(['https://a/'], served({ 'https://a/stage/otanim/index.json': await index({ 'header/x': ['header/x.otanim', header] }, 2) }).get)
    await expect(later('header/x')).rejects.toThrow('not a stage index')
    for (const file of ['../other.otanim', 'https://elsewhere/x.otanim', '/x.otanim', 'header/../../x.otanim']) {
      const outside = publishedStage(['https://a/'], served({ 'https://a/stage/otanim/index.json': await index({ 'header/x': [file, header] }) }).get)
      await expect(outside('header/x')).rejects.toThrow('not among the published')
    }
  })
})

describe('solo stage selection', () => {
  it('draws parts independently and excludes preset-only sets', async () => {
    const { get } = served({
      '/stage/catalog.json': JSON.stringify({ version: 1, sets: {
        header: { dojo: { random: false }, a: {}, b: {} },
        scene: { a: {}, b: {} },
        dancers: { c: { leave: 400 } },
        renda: { d: { spread: [[0, 150]] } },
      } }),
    })
    const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(0.99)
    try {
      expect(await folderStage('/stage/', get).choose()).toEqual({
        header: 'a', scene: 'b', dancers: 'c', leave: 400, renda: 'd', scatter: [0, 150],
      })
    } finally {
      random.mockRestore()
    }
  })

  it('draws only what is over and under two lanes for a play of two, and passes over a pack made for one', async () => {
    const { get } = served({
      '/stage/catalog.json': JSON.stringify({
        version: 1,
        presets: { both: { header: 'b', scene: 'b' }, alone: { header: 'b', singleOnly: true } },
        sets: {
          header: { a: {}, b: { random: false } },
          scene: { a: {}, b: { random: false } },
          dancers: { c: {} },
          footer: { a: {} },
          renda: { d: { spread: [[0, 150]] } },
        },
      }),
    })
    const stage = folderStage('/stage/', get)
    expect(await stage.choose(undefined, true)).toEqual({ header: 'a', renda: 'd', scatter: [0, 150] })
    expect((await stage.choose('both', true)).header).toBe('b')
    expect((await stage.choose('alone', true)).header).toBe('a')
    expect((await stage.choose('alone')).header).toBe('b')
  })

  it('uses the next catalog mirror and skips unavailable files and incomplete troupes', async () => {
    const names = ['header/b', ...[0, 1, 2, 3].map(i => 'dancers/c_' + i)]
    const { get } = served({
      '/a/assets/stage/otanim/index.json': await index(Object.fromEntries(names.map(n => [n, [n, text(n)]]))),
      '/b/stage/bundle/2/catalog.json': JSON.stringify({ version: 1, sets: {
        header: { a: {}, b: {} }, dancers: { c: {} },
      } }),
    })
    expect(await publishedStage(['/a/assets', '/b/'], get).choose()).toEqual({ header: 'b' })
  })

  it('keeps older folders without a catalog usable', async () => {
    expect((await folderStage('/stage/', served({}).get).choose()).scene).toBe('common_0')
  })
})

describe('a chart asking for its own backdrop', () => {
  const catalog = JSON.stringify({
    version: 1,
    presets: { MIKU: { header: 'miku', scene: 'miku', clear: '-', dancers: 'pair', footer: 'gone', chibi: 'small' } },
    sets: {
      header: { a: {}, miku: { random: false } },
      scene: { a: {}, miku: { random: false } },
      clear: { a: {} },
      dancers: { many: { leave: 400 }, pair: { random: false, members: 2, leadFirst: true, leaveEach: [240, 400] } },
      footer: { a: {} },
    },
  })
  const stage = () => folderStage('/stage/', served({ '/stage/catalog.json': catalog }).get)

  it('has the sets its pack names, none where it says so, and any where the catalog has no such set', async () => {
    expect(await stage().choose(' miku ')).toEqual({
      header: 'miku',
      scene: 'miku',
      dancers: 'pair',
      leave: undefined,
      troupe: { members: 2, dance: undefined, leaveEach: [240, 400], leadFirst: true, movie: undefined },
      footer: 'a',
      chibi: 'small',
    })
  })

  it('is drawn at random for a name no pack has', async () => {
    expect(await stage().choose('MIKU2')).toEqual({ header: 'a', scene: 'a', clear: 'a', dancers: 'many', leave: 400, footer: 'a' })
    expect([await stage().knows('Miku'), await stage().knows('MIKU2')]).toEqual([true, false])
  })
})

describe('the troupe', () => {
  const at = (time: number, gauge: number, clear = false) => ({ time, bpm: 120, clear, full: false, dark: false, gauge })

  it('opens with its lead alone where the catalog says so, and never has more than it is', () => {
    const troupe = new Troupe({ members: 3, leadFirst: true })
    const out = () => [0, 1, 2, 3, 4].filter((slot) => troupe.frameOf(slot) >= 0)
    for (let time = 0; time < 3; time += 0.05) troupe.follow(at(time, 0))
    expect(out()).toEqual([0])
    for (let time = 3; time < 8; time += 0.05) troupe.follow(at(time, 0.3))
    expect(out()).toEqual([0, 1])
    for (let time = 8; time < 12; time += 0.05) troupe.follow(at(time, 1, true))
    expect(out()).toEqual([0, 1, 2])
  })
})
