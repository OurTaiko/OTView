// Reads the text of one subtitle line into its spans (the game's LyricText.cs): ASS override
// blocks ({\k50\c&H00FFFF&}), and for the timed-text formats also their tags (<i>, <font color>,
// WebVTT's <c.yellow>) and word times (<00:12.50>, which start a karaoke syllable). Left out, as in
// the game: other fonts, bold, rotation, clipping, transforms (\t) and drawings (\p).

import type { Colour, Karaoke, LyricLine, LyricSpan, LyricStyle } from './track'

export type TextOptions = {
  /** The timed-text tags are read. */
  markup?: boolean
  wrapStyle?: number
  /** Reads a word time: seconds on the song's clock, or null for a tag that is not one. */
  wordTime?: (tag: string) => number | null
  /** An ASS style by name, for \r. */
  named?: (name: string) => LyricStyle | undefined
}

/** A decimal number, or null. */
export function decimal(text: string | undefined): number | null {
  const value = text?.trim() ?? ''
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value) ? Number(value) : null
}

/** A whole number, or null. */
export function whole(text: string | undefined): number | null {
  const value = text?.trim() ?? ''
  return /^[+-]?\d+$/.test(value) ? Number(value) : null
}

/** &H…& hexadecimal, or a decimal number as SSA styles write colours. */
export function assNumber(text: string): number | null {
  const value = text.trim().replace(/^&+|&+$/g, '')
  if (/^h/i.test(value)) return /^h[0-9a-f]{1,8}$/i.test(value) ? Number.parseInt(value.slice(1), 16) : null
  const number = whole(value)
  return number === null ? null : number >>> 0
}

/** A style's colour, &HAABBGGRR with the alpha counting transparency. */
export function styleColour(text: string, fallback: Colour): Colour {
  const value = assNumber(text)
  return value === null ? fallback : [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, 255 - (value >>> 24)]
}

const names: Record<string, Colour> = {
  white: [255, 255, 255, 255],
  lime: [0, 255, 0, 255],
  cyan: [0, 255, 255, 255],
  red: [255, 0, 0, 255],
  yellow: [255, 255, 0, 255],
  magenta: [255, 0, 255, 255],
  blue: [0, 0, 255, 255],
  black: [0, 0, 0, 255],
}

/** #rrggbb, #rgb (each perhaps with an alpha) or a colour name, WebVTT's classes among them. */
export function htmlColour(text: string | null): Colour | null {
  const value = (text ?? '').trim().toLowerCase()
  if (Object.hasOwn(names, value)) return names[value]
  const digits = value.replace(/^#/, '')
  if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(digits)) return null
  const pairs = digits.length < 6 ? [...digits].map((digit) => digit + digit) : (digits.match(/../g) ?? [])
  const [r, g, b, a = 255] = pairs.map((pair) => Number.parseInt(pair, 16))
  return [r, g, b, a]
}

/** SSA's \a: 1–3 bottom, +4 top, +8 middle; 0 for none of them. */
export function legacyAlignment(a: number): number {
  if (a >= 1 && a <= 3) return a
  if (a >= 5 && a <= 7) return a + 2
  if (a >= 9 && a <= 11) return a - 5
  return 0
}

/** An override block's tags in order: \k50 → ['k', '50'], \pos(1,2) → ['pos', '1,2']. */
export function tagsOf(block: string): [string, string][] {
  const tags: [string, string][] = []
  let i = block.indexOf('\\')
  while (i >= 0 && i < block.length) {
    const start = i + 1
    const rest = block.slice(start)
    // \fnArial and \rStyle carry their argument in letters.
    const name = /^\d/.test(rest) ? (/^\d[a-z]?/i.exec(rest)?.[0] ?? '') : /^fn/.test(rest) ? 'fn' : /^r/.test(rest) ? 'r' : (/^[a-z]*/i.exec(rest)?.[0] ?? '')
    const from = start + name.length
    let end = from
    if (block[from] === '(') {
      for (let depth = 0; end < block.length; end++) {
        if (block[end] === '(') depth += 1
        else if (block[end] === ')' && --depth === 0) {
          end += 1
          break
        }
      }
    } else {
      end = block.indexOf('\\', from)
      if (end < 0) end = block.length
    }
    let argument = block.slice(from, end).trim()
    if (argument.startsWith('(')) argument = argument.replace(/^[()]+|[()]+$/g, '')
    if (name) tags.push([name, argument])
    i = end < block.length ? block.indexOf('\\', end) : -1
  }
  return tags
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', lrm: '', rlm: '' }

type Look = Pick<LyricSpan, 'primary' | 'secondary' | 'fontSize' | 'spacing' | 'italic' | 'underline' | 'strikeOut'> & { scaleY: number }

function lookOf({ primary, secondary, fontSize, spacing, italic, underline, strikeOut, scaleY }: LyricStyle): Look {
  return { primary, secondary, fontSize, spacing, italic, underline, strikeOut, scaleY }
}

function attribute(tag: string, name: string): string | null {
  const found = new RegExp(`${name}[^=]*=\\s*(?:"([^"]*)"?|'([^']*)'?|([^\\s]*))`, 'i').exec(tag)
  return found ? (found[1] ?? found[2] ?? found[3]) : null
}

/** One line being read. */
class Reading {
  private readonly style: LyricStyle
  private look: Look
  private chunk = ''
  /** The syllable the next text belongs to, and where a \k after it starts. */
  private syllable: { karaoke: Karaoke; from: number; to: number } = { karaoke: 'none', from: 0, to: 0 }
  private nextSyllable = 0
  private wordTimed = false
  private drawing = false
  private placed = false
  private aligned = false
  private faded = false
  /** The timed-text tags open. */
  private readonly open = { i: 0, u: 0, s: 0, rt: 0 }
  private readonly colours: Colour[] = []

  constructor(
    private readonly line: LyricLine,
    private readonly options: TextOptions,
  ) {
    this.style = line.style
    this.look = lookOf(line.style)
  }

  read(text: string): void {
    const { markup } = this.options
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (c === '{') {
        const close = text.indexOf('}', i + 1)
        if (close < 0) {
          this.chunk += text.slice(i)
          break
        }
        const block = text.slice(i + 1, close)
        i = close
        if (!block.includes('\\')) continue
        // Border, shadow and box are the line's: only overrides before its first text set them.
        const first = this.line.spans.length === 0 && this.chunk === ''
        this.flush()
        for (const [name, argument] of tagsOf(block)) this.apply(name, argument, first)
        continue
      }
      if (c === '\\' && !markup) {
        const next = text[i + 1]
        const written = next === 'N' ? '\n' : next === 'n' ? (this.options.wrapStyle === 2 ? '\n' : ' ') : next === 'h' ? '\u00a0' : null
        if (written !== null) {
          this.chunk += written
          i += 1
          continue
        }
      }
      if (markup && c === '<') {
        const close = text.indexOf('>', i + 1)
        if (close > i && this.tag(text.slice(i + 1, close).trim())) {
          i = close
          continue
        }
      }
      if (markup && c === '&') {
        const semi = text.indexOf(';', i + 1)
        const entity = semi > i && semi - i <= 6 ? text.slice(i + 1, semi) : ''
        if (Object.hasOwn(ENTITIES, entity)) {
          this.chunk += ENTITIES[entity]
          i = semi
          continue
        }
      }
      if (c !== '\r') this.chunk += c
    }
    this.flush()
    this.finish()
  }

  /** What was read since the last change of look becomes a span. */
  private flush(): void {
    const { look, open, syllable } = this
    if (this.chunk && !this.drawing && open.rt === 0) {
      this.line.spans.push({
        text: this.chunk,
        primary: look.primary,
        secondary: look.secondary,
        fontSize: (look.fontSize * look.scaleY) / 100,
        spacing: look.spacing,
        italic: look.italic || open.i > 0,
        underline: look.underline || open.u > 0,
        strikeOut: look.strikeOut || open.s > 0,
        ...syllable,
      })
    }
    this.chunk = ''
  }

  private finish(): void {
    const { spans } = this.line
    const length = this.line.end - this.line.start
    // A syllable still open runs to the line's end; on a line without one it is sung at once.
    for (const span of spans) if (span.karaoke !== 'none' && span.to === Infinity) span.to = length === Infinity ? span.from : length
    // Trailing breaks and spaces would only move the text off its margin.
    while (spans.length > 0) {
      const last = spans[spans.length - 1]
      last.text = last.text.replace(/[\n ]+$/, '')
      if (last.text) break
      spans.pop()
    }
  }

  /** A timed-text tag or word time; false for what is neither (it is kept as text). */
  private tag(tag: string): boolean {
    const at = this.options.wordTime?.(tag) ?? null
    if (at !== null) {
      this.flush()
      const from = at - this.line.start
      for (const span of this.line.spans) {
        // The words before the first time are sung from the line's start until it.
        if (!this.wordTimed) Object.assign(span, { karaoke: 'sweep', from: 0, to: from } satisfies Partial<LyricSpan>)
        else if (span.to === Infinity) span.to = from
      }
      this.wordTimed = true
      this.syllable = { karaoke: 'sweep', from, to: Infinity }
      return true
    }
    const lower = tag.toLowerCase()
    const closing = lower.startsWith('/')
    const name = closing ? lower.slice(1).trim() : lower
    const [head] = name.split(/[ .\t]/)
    if (['b', 'lang', 'v', 'ruby', 'span'].includes(head)) return true
    if (head === 'i' || head === 'u' || head === 's' || head === 'rt') {
      this.flush()
      this.open[head] = Math.max(0, this.open[head] + (closing ? -1 : 1))
      return true
    }
    if (head !== 'font' && head !== 'c') return false
    this.flush()
    if (closing) {
      this.look.primary = this.colours.pop() ?? this.look.primary
      return true
    }
    this.colours.push(this.look.primary)
    for (const asked of head === 'font' ? [attribute(tag, 'color')] : name.split('.').slice(1)) this.look.primary = htmlColour(asked) ?? this.look.primary
    return true
  }

  private apply(name: string, argument: string, first: boolean): void {
    const { line, look, style } = this
    const number = decimal(argument)
    const list = argument.split(',').map(decimal)
    const numbers = list.every((value): value is number => value !== null) ? list : []
    const colour = assNumber(argument)
    const bgr = (alpha: number): Colour | null => (colour === null ? null : [colour & 255, (colour >>> 8) & 255, (colour >>> 16) & 255, alpha])
    const clear = colour === null ? null : 255 - (colour & 255)
    const seen = (was: Colour, alpha: number | null): Colour => (alpha === null ? was : [was[0], was[1], was[2], alpha])
    const flag = (fallback: boolean): boolean => {
      const value = whole(argument)
      return value === null ? fallback : value !== 0
    }
    switch (name) {
      case 'c':
      case '1c':
        look.primary = bgr(look.primary[3]) ?? look.primary
        break
      case '2c':
        look.secondary = bgr(look.secondary[3]) ?? look.secondary
        break
      case '3c':
        if (first) style.outline = bgr(style.outline[3]) ?? style.outline
        break
      case '4c':
        if (first) style.back = bgr(style.back[3]) ?? style.back
        break
      case 'alpha':
        look.primary = seen(look.primary, clear)
        look.secondary = seen(look.secondary, clear)
        if (first) {
          style.outline = seen(style.outline, clear)
          style.back = seen(style.back, clear)
        }
        break
      case '1a':
        look.primary = seen(look.primary, clear)
        break
      case '2a':
        look.secondary = seen(look.secondary, clear)
        break
      case '3a':
        if (first) style.outline = seen(style.outline, clear)
        break
      case '4a':
        if (first) style.back = seen(style.back, clear)
        break
      case 'i':
        look.italic = flag(style.italic)
        break
      case 'u':
        look.underline = flag(style.underline)
        break
      case 's':
        look.strikeOut = flag(style.strikeOut)
        break
      case 'fs':
        // A sign makes it a change, a tenth of the size a step.
        if (/^[+-]/.test(argument)) {
          if (number !== null) look.fontSize = Math.max(1, look.fontSize * (1 + number / 10))
        } else look.fontSize = number !== null && number > 0 ? number : style.fontSize
        break
      case 'fscy':
        look.scaleY = number ?? style.scaleY
        break
      case 'fscx':
        if (first) style.scaleX = number ?? style.scaleX
        break
      case 'fsp':
        look.spacing = number ?? style.spacing
        break
      case 'bord':
        if (first && number !== null) style.outlineWidth = Math.max(0, number)
        break
      case 'shad':
        if (first && number !== null) style.shadow = Math.max(0, number)
        break
      case 'an':
      case 'a': {
        const asked = whole(argument) ?? 0
        const alignment = name === 'a' ? legacyAlignment(asked) : asked
        if (this.aligned || alignment < 1 || alignment > 9) break
        line.alignment = alignment
        this.aligned = true
        break
      }
      case 'pos':
      case 'move': {
        if (this.placed || numbers.length < (name === 'pos' ? 2 : 4)) break
        const [x, y, x2, y2, from = 0, to = 0] = numbers
        line.position = { x, y }
        if (name === 'move') line.move = { x: x2, y: y2, from: numbers.length >= 6 ? from / 1000 : 0, to: numbers.length >= 6 ? to / 1000 : 0 }
        this.placed = true
        break
      }
      case 'fad':
        if (this.faded || numbers.length < 2) break
        line.fadeIn = numbers[0] / 1000
        line.fadeOut = numbers[1] / 1000
        this.faded = true
        break
      case 'fade': {
        if (this.faded || numbers.length < 7) break
        const [a0, a1, a2, t0, t1, t2, t3] = numbers
        line.fade = { alphas: [a0, a1, a2], times: [t0 / 1000, t1 / 1000, t2 / 1000, t3 / 1000] }
        this.faded = true
        break
      }
      case 'k':
      case 'K':
      case 'kf':
      case 'ko': {
        if (number === null) break
        const from = this.nextSyllable
        this.nextSyllable = from + Math.max(0, number) / 100
        this.syllable = { karaoke: name === 'k' || name === 'ko' ? 'fill' : 'sweep', from, to: this.nextSyllable }
        break
      }
      case 'r':
        this.look = lookOf((argument ? this.options.named?.(argument) : undefined) ?? style)
        break
      case 'p':
        this.drawing = (whole(argument) ?? 0) > 0
        break
    }
  }
}

/** Fills the line's spans (and its own place, fades and border) from its text, starting in its style. */
export function readText(line: LyricLine, text: string, options: TextOptions): void {
  new Reading(line, options).read(text)
}
