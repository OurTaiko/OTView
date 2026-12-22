// A recorded play (the game's `Online.PlayRecord`, version 1 or 2), read from its JSON with the
// game's limits (`PlayRecord.FromJson`) and put back on a chart as `ChartModifiers.Apply(chart,
// record)` does.

import { NoteKind, type TaikoChart } from 'tjaparser/chart'
import * as moji from 'tjaparser/moji'

const MAX_INPUTS = 100000
const MAX_FLIPPED = 100000
const MAX_TIME_MS = 86400000
const DEFAULT_SPEED = 10
const MAX_LENGTH = 8 * 1024 * 1024
const INT32_MIN = -2147483648
const INT32_MAX = 2147483647

/** Named PlayRecord here: TypeScript has a `Record` of its own. */
export type PlayRecord = {
  /** Judged chart time in ms and the type: 0 left ka, 1 left don, 2 right don, 3 right ka. */
  inputs: [number, number][]
  /** The scroll speed in tenths (10 = ×1.0). */
  speed: number
  inverse: boolean
  display: boolean
  /** The notes ランダム changed the colour of: indexes into the chart's notes, ascending. */
  flipped: number[]
}

// The game tells a whole number written as one (1) from the same number written as a fraction
// (1.0, 1e0), which JSON.parse does not, so the record is read by the few lines below: strict
// JSON (RFC 8259), a number kept as it was written, an object's later duplicate key replacing
// the earlier one.

/** A number as its text. */
type JsonNumber = { readonly written: string }
type Json = null | boolean | string | JsonNumber | Json[] | Map<string, Json>

/** As deep as .NET's reader goes by default. */
const MAX_DEPTH = 64
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y
const WHOLE = /^-?(?:0|[1-9][0-9]*)$/
const ESCAPES: { [key: string]: string } = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

/** Thrown inside the reader for anything that is not JSON; `readRecord` answers undefined. */
class NotJson extends Error {}

class JsonReader {
  private readonly text: string
  private at = 0

  constructor(text: string) {
    this.text = text
  }

  /** The whole text as one value. */
  read(): Json {
    const value = this.value(1)
    this.space()
    if (this.at < this.text.length) throw new NotJson()
    return value
  }

  private space(): void {
    for (;;) {
      const c = this.text.charCodeAt(this.at)
      if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return
      this.at++
    }
  }

  private word(word: string): void {
    if (!this.text.startsWith(word, this.at)) throw new NotJson()
    this.at += word.length
  }

  private value(depth: number): Json {
    this.space()
    switch (this.text[this.at]) {
      case '{':
        return this.object(depth)
      case '[':
        return this.array(depth)
      case '"':
        return this.string()
      case 't':
        this.word('true')
        return true
      case 'f':
        this.word('false')
        return false
      case 'n':
        this.word('null')
        return null
      default:
        return this.number()
    }
  }

  private number(): JsonNumber {
    NUMBER.lastIndex = this.at
    const match = NUMBER.exec(this.text)
    if (!match) throw new NotJson()
    this.at = NUMBER.lastIndex
    return { written: match[0] }
  }

  private string(): string {
    const text = this.text
    let out = ''
    let from = ++this.at
    for (;;) {
      if (this.at >= text.length) throw new NotJson()
      const c = text.charCodeAt(this.at)
      if (c < 0x20) throw new NotJson()
      if (c === 0x22) {
        out += text.slice(from, this.at++)
        return out
      }
      if (c !== 0x5c) {
        this.at++
        continue
      }
      out += text.slice(from, this.at)
      const escape = text[this.at + 1]
      if (escape === 'u') {
        const hex = text.slice(this.at + 2, this.at + 6)
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new NotJson()
        out += String.fromCharCode(parseInt(hex, 16))
        this.at += 6
      } else {
        const plain = escape === undefined ? undefined : ESCAPES[escape]
        if (plain === undefined) throw new NotJson()
        out += plain
        this.at += 2
      }
      from = this.at
    }
  }

  private array(depth: number): Json[] {
    if (depth > MAX_DEPTH) throw new NotJson()
    const items: Json[] = []
    this.at++
    this.space()
    if (this.text[this.at] === ']') {
      this.at++
      return items
    }
    for (;;) {
      items.push(this.value(depth + 1))
      this.space()
      const c = this.text[this.at++]
      if (c === ']') return items
      if (c !== ',') throw new NotJson()
    }
  }

  private object(depth: number): Map<string, Json> {
    if (depth > MAX_DEPTH) throw new NotJson()
    const fields = new Map<string, Json>()
    this.at++
    this.space()
    if (this.text[this.at] === '}') {
      this.at++
      return fields
    }
    for (;;) {
      this.space()
      if (this.text[this.at] !== '"') throw new NotJson()
      const key = this.string()
      this.space()
      if (this.text[this.at++] !== ':') throw new NotJson()
      fields.set(key, this.value(depth + 1))
      this.space()
      const c = this.text[this.at++]
      if (c === '}') return fields
      if (c !== ',') throw new NotJson()
    }
  }
}

function isNumber(value: Json | undefined): value is JsonNumber {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Map)
}

/** A whole number written as one (1, not 1.0), within the limits. */
function int(value: Json | undefined, minimum: number, maximum: number): number | undefined {
  if (!isNumber(value) || !WHOLE.test(value.written)) return undefined
  // Past 2^53 the number read is only near the one written, and far outside every limit here.
  const number = Number(value.written)
  if (!(number >= minimum && number <= maximum)) return undefined
  // "-0" is the whole number 0.
  return number === 0 ? 0 : number
}

function bool(value: Json | undefined): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

/** The record, or undefined for anything the game would refuse. */
export function readRecord(json: string): PlayRecord | undefined {
  if (json.trim() === '' || json.length > MAX_LENGTH) return undefined
  let root: Json
  try {
    root = new JsonReader(json).read()
  } catch (error) {
    if (error instanceof NotJson) return undefined
    throw error
  }
  if (!(root instanceof Map)) return undefined
  const version = int(root.get('version'), 1, 2)
  if (version === undefined) return undefined
  if (int(root.get('audio_offset_ms'), INT32_MIN, INT32_MAX) === undefined) return undefined
  if (int(root.get('visual_offset_ms'), INT32_MIN, INT32_MAX) === undefined) return undefined
  const inputs = root.get('inputs')
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS) return undefined
  const record: PlayRecord = { inputs: [], speed: DEFAULT_SPEED, inverse: false, display: false, flipped: [] }
  for (const pair of inputs) {
    if (!Array.isArray(pair) || pair.length !== 2 || !isNumber(pair[0])) return undefined
    const ms = Number(pair[0].written)
    if (!Number.isFinite(ms) || Math.abs(ms) > MAX_TIME_MS) return undefined
    const type = int(pair[1], 0, 3)
    if (type === undefined) return undefined
    record.inputs.push([ms, type])
  }
  if (version === 1) return record
  const options = root.get('options')
  if (!(options instanceof Map)) return undefined
  const speed = int(options.get('speed'), 1, 40)
  if (speed === undefined) return undefined
  record.speed = speed
  if (int(options.get('random'), 0, 2) === undefined) return undefined
  const inverse = bool(options.get('inverse'))
  const display = bool(options.get('display'))
  if (inverse === undefined || display === undefined) return undefined
  record.inverse = inverse
  record.display = display
  const flipped = options.get('flipped')
  if (!Array.isArray(flipped) || flipped.length > MAX_FLIPPED) return undefined
  let last = -1
  for (const item of flipped) {
    const index = int(item, last + 1, INT32_MAX)
    if (index === undefined) return undefined
    record.flipped.push(index)
    last = index
  }
  return record
}

function swap(kind: NoteKind): NoteKind {
  switch (kind) {
    case NoteKind.Don:
      return NoteKind.Ka
    case NoteKind.Ka:
      return NoteKind.Don
    case NoteKind.BigDon:
      return NoteKind.BigKa
    case NoteKind.BigKa:
      return NoteKind.BigDon
    default:
      return kind
  }
}

/** The chart as it was played: ドロン, あべこべ, ランダム's flips as they fell, the scroll speed. */
export function applyRecord(record: PlayRecord, chart: TaikoChart): void {
  const speed = record.speed / DEFAULT_SPEED
  // The flips are in ascending order: the next one still ahead.
  let next = 0
  for (let i = 0; i < chart.notes.length; i++) {
    const note = chart.notes[i]
    if (record.display) note.display = false
    if (record.inverse) note.kind = swap(note.kind)
    if (next < record.flipped.length && record.flipped[next] === i) {
      next++
      note.kind = swap(note.kind)
    }
    note.scrollX *= speed
  }
  for (const bar of chart.bars) bar.scrollX *= speed
  moji.assign(chart)
}
