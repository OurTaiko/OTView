// The lyric files a chart names in LYRICS (the game's LyricFile.cs): LRC with enhanced word times,
// SRT, WebVTT and ASS/SSA, told apart by their extension. Times count from the song's start, as a
// chart's do.

import { readAss } from './ass'
import { readText } from './text'
import { emptyTrack, plainStyle, type LyricLine, type LyricTrack } from './track'

export const lyricExtensions = ['.lrc', '.srt', '.vtt', '.ass', '.ssa'] as const

/** The lyrics of a file, by its name; null for a file of another kind. */
export function readLyrics(name: string, text: string): LyricTrack | null {
  const plain = text.replace(/\r\n?/g, '\n').replace(/^\ufeff+/, '')
  switch (/\.[^./\\]*$/.exec(name)?.[0].toLowerCase()) {
    case '.lrc':
      return lrc(plain)
    case '.srt':
      return cues(plain, false)
    case '.vtt':
      return cues(plain, true)
    case '.ass':
    case '.ssa':
      return readAss(plain)
    default:
      return null
  }
}

/** Hours, minutes, seconds and a fraction of one to three digits. */
function clock(hours: string | undefined, minutes: string, seconds: string, fraction: string | undefined): number {
  return Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds) + (fraction ? Number(fraction) / 10 ** fraction.length : 0)
}

/** A line of a timed-text format, in the default style at the bottom of a 1920 × 1080 canvas. */
function add(track: LyricTrack, start: number, end: number, body: string, wordTime?: (tag: string) => number | null): void {
  const { alignment, marginL, marginR, marginV } = plainStyle
  const line: LyricLine = {
    start,
    end,
    layer: 0,
    order: track.lines.length,
    style: { ...plainStyle },
    alignment,
    marginL,
    marginR,
    marginV,
    position: null,
    move: null,
    fadeIn: 0,
    fadeOut: 0,
    fade: null,
    noWrap: false,
    spans: [],
  }
  readText(line, body, { markup: true, wordTime })
  if (line.spans.length > 0) track.lines.push(line)
}

const LRC_TIME = /^\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/
const LRC_WORD = /^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$/
const LRC_INLINE = /\[(\d+:\d{1,2}(?:[.:]\d{1,3})?)\]/g
const LRC_OFFSET = /^\[offset:\s*([+-]?\d+)\s*\]/i

/**
 * `[mm:ss.xx]text`, several leading times for a repeated line; `<mm:ss.xx>` (or an inline
 * `[mm:ss.xx]`) in the text times each word. `[offset:+n]` shows the lyrics n ms earlier. A line
 * lasts until the next one; an empty one only ends the line before.
 */
function lrc(text: string): LyricTrack {
  const entries: { time: number; first: number; body: string }[] = []
  let offset = 0
  for (const raw of text.split('\n')) {
    let line = raw.trim()
    const shifted = LRC_OFFSET.exec(line)
    if (shifted) {
      offset = Number(shifted[1]) / 1000
      continue
    }
    const times: number[] = []
    for (let match = LRC_TIME.exec(line); match; match = LRC_TIME.exec(line)) {
      times.push(clock(undefined, match[1], match[2], match[3]))
      line = line.slice(match[0].length)
    }
    for (const time of times) entries.push({ time, first: times[0], body: line })
  }
  entries.sort((a, b) => a.time - b.time)
  const track = emptyTrack()
  entries.forEach(({ time, first, body }, i) => {
    if (!body.trim()) return
    const next = entries.slice(i + 1).find((entry) => entry.time > time)
    // A repeated line's word times are written for its first time.
    const shift = time - first - offset
    add(track, time - offset, next ? next.time - offset : Infinity, body.replace(LRC_INLINE, '<$1>'), (tag) => {
      const word = LRC_WORD.exec(tag)
      return word ? clock(undefined, word[1], word[2], word[3]) + shift : null
    })
  })
  return track
}

const CUE_TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/

/**
 * SRT's numbered cues (`00:00:01,000 --> 00:00:04,000`, then the text until an empty line) and
 * WebVTT's, whose NOTE, STYLE and REGION blocks and cue settings are passed over and whose
 * `<00:00:01.500>` times a word.
 */
function cues(text: string, vtt: boolean): LyricTrack {
  const track = emptyTrack()
  for (const block of text.split(/\n[ \t]*\n/)) {
    const lines = block.replace(/^(?:[ \t]*\n)+/, '').split('\n')
    if (vtt && /^\s*(?:WEBVTT|NOTE|STYLE|REGION)/.test(lines[0])) continue
    const timing = lines.findIndex((line) => line.includes('-->'))
    if (timing < 0) continue
    const [start, end] = lines[timing].split('-->').map((side) => CUE_TIME.exec(side))
    if (!start || !end) continue
    const from = clock(start[1], start[2], start[3], start[4])
    const to = clock(end[1], end[2], end[3], end[4])
    if (to <= from) continue
    const wordTime = (tag: string) => {
      const word = CUE_TIME.exec(tag)
      return word && word[0].length === tag.length ? clock(word[1], word[2], word[3], word[4]) : null
    }
    add(track, from, to, lines.slice(timing + 1).join('\n'), vtt ? wordTime : undefined)
  }
  return track
}
