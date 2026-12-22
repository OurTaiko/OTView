import { describe, expect, it } from 'vitest'
import { readLyrics } from '../src/engine/lyrics/read'
import { linesAt, mergeTracks, opacityAt, positionAt, type LyricTrack } from '../src/engine/lyrics/track'

const read = (name: string, text: string): LyricTrack => {
  const track = readLyrics(name, text)
  if (!track) throw new Error(`${name} is not read`)
  return track
}
const textOf = (track: LyricTrack, at: number) => linesAt(track, at).map((line) => line.spans.map((span) => span.text).join(''))

describe('LRC', () => {
  it('shows a line until the next one, an empty one ending it, with the offset taken off', () => {
    const track = read('song.LRC', '\ufeff[ti:x]\r\n[offset:+500]\r\n[00:10.50]one\r\n[00:12.00]\r\n[01:00.5][00:20]twice')
    expect(textOf(track, 9.9)).toEqual([])
    expect(textOf(track, 10)).toEqual(['one'])
    expect(textOf(track, 11.5)).toEqual([])
    expect(textOf(track, 19.5)).toEqual(['twice'])
    expect(textOf(track, 1000)).toEqual(['twice'])
  })

  it('times the words of a repeated line from each of its times', () => {
    const track = read('a.lrc', '[00:10][00:30]a <00:11>b <00:12>c\n[00:40]')
    const [first, second] = track.lines
    expect(second.start).toBe(30)
    for (const line of [first, second]) {
      expect(line.spans.map(({ text, karaoke, from, to }) => [text, karaoke, from, to])).toEqual([
        ['a ', 'sweep', 0, 1],
        ['b ', 'sweep', 1, 2],
        ['c', 'sweep', 2, line === first ? 20 : 10],
      ])
    }
  })
})

describe('SRT and WebVTT', () => {
  it('reads cues with their tags and entities', () => {
    const track = read('a.srt', '1\n00:00:01,000 --> 00:00:04,000\n<i>slanted</i> <font color="#ff8000">orange</font> &amp; a<b\n\n2\n00:00:05,000 --> 00:00:04,000\nnever\n')
    expect(textOf(track, 1)).toEqual(['slanted orange & a<b'])
    const spans = track.lines[0].spans
    expect(spans[0].italic).toBe(true)
    expect(spans.find((span) => span.text === 'orange')?.primary).toEqual([255, 128, 0, 255])
    expect(track.lines).toHaveLength(1)
  })

  it('passes over notes and settings, and times words', () => {
    const track = read('a.vtt', 'WEBVTT\n\nNOTE 00:01.000 --> 00:02.000\nno\n\nid\n00:01.000 --> 00:03.000 align:start\n<c.yellow>x</c><00:00:02.000>y')
    expect(track.lines).toHaveLength(1)
    const [x, y] = track.lines[0].spans
    expect(x).toMatchObject({ text: 'x', primary: [255, 255, 0, 255], karaoke: 'sweep', from: 0, to: 1 })
    expect(y).toMatchObject({ text: 'y', from: 1, to: 2 })
  })
})

describe('ASS', () => {
  const script = (events: string, info = 'PlayResX: 640\nPlayResY: 360') =>
    `[Script Info]\n${info}\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\n` +
    `Style: Default,Arial,20,&H00FFFFFF,&H00000000,2,0,2,10,10,10\nStyle: Top,Arial,30,&H800000FF,&H0000FF00,1,1,8,5,5,20\n\n` +
    `[Events]\nFormat: Layer, Start, End, Style, MarginV, Text\n${events}`

  it('reads styles, margins and the commas of the text', () => {
    const track = read('a.ass', script('Dialogue: 1,0:00:01.00,0:00:03.50,Top,0,a, b\\Nc\nDialogue: 0,0:00:01.00,0:00:02.00,None,33,under\nComment: 0,0:00:01.00,0:00:02.00,Top,0,no'))
    expect([track.width, track.height]).toEqual([640, 360])
    expect(textOf(track, 1)).toEqual(['under', 'a, b\nc'])
    const [top, under] = track.lines
    expect(top.style).toMatchObject({ fontSize: 30, primary: [255, 0, 0, 127], outline: [0, 255, 0, 255] })
    expect([top.alignment, top.marginV, under.marginV]).toEqual([8, 20, 33])
  })

  it('reads overrides: colours, karaoke, places and fades', () => {
    const track = read('a.ass', script('Dialogue: 0,0:00:10.00,0:00:14.00,Default,0,{\\an7\\pos(10,20)\\fad(500,1000)\\bord5\\k50}la{\\kf100\\1c&HFF0000&}li{\\t(\\fs40)\\p1}m 0 0{\\p0} lu'))
    const [line] = track.lines
    expect([line.alignment, line.style.outlineWidth]).toEqual([7, 5])
    expect(positionAt(line, 11)).toEqual({ x: 10, y: 20 })
    expect(line.spans.map(({ text, karaoke, from, to }) => [text, karaoke, from, to])).toEqual([
      ['la', 'fill', 0, 0.5],
      ['li', 'sweep', 0.5, 1.5],
      [' lu', 'sweep', 0.5, 1.5],
    ])
    expect(line.spans[1].primary).toEqual([0, 0, 255, 255])
    expect(opacityAt(line, 10.25)).toBeCloseTo(0.5)
    expect(opacityAt(line, 12)).toBe(1)
    expect(opacityAt(line, 13.5)).toBeCloseTo(0.5)
  })

  it('moves a line between the times given', () => {
    const [line] = read('a.ass', script('Dialogue: 0,0:00:00.00,0:00:04.00,Default,0,{\\move(0,0,100,200,1000,2000)}x')).lines
    expect(positionAt(line, 0.5)).toEqual({ x: 0, y: 0 })
    expect(positionAt(line, 1.5)).toEqual({ x: 50, y: 100 })
    expect(positionAt(line, 3)).toEqual({ x: 100, y: 200 })
  })

  it('is laid on the first file of several', () => {
    const merged = mergeTracks([read('a.lrc', '[00:01]one'), read('b.ass', script('Dialogue: 0,0:00:01.00,0:00:02.00,Default,0,{\\pos(320,180)}two'))])
    expect([merged.width, merged.height]).toEqual([1920, 1080])
    expect(positionAt(merged.lines[1], 1)).toEqual({ x: 960, y: 540 })
    expect(merged.lines[1].spans[0].fontSize).toBe(60)
    expect(textOf(merged, 1)).toEqual(['one', 'two'])
  })
})

it('leaves a file of another kind alone', () => {
  expect(readLyrics('a.txt', '[00:01]x')).toBeNull()
})
