// The lyrics over the whole picture, on the song's clock (the game's LyricsView). Each line shown
// is one picture, drawn into a canvas of its own and laid in the scene as a sprite: its spans keep
// their sizes, italics and colours, a karaoke syllable turns from the secondary to the primary
// colour as it is sung, and the line takes its place from \pos and \move or from its alignment and
// margins, lines in the same place stacking as in ASS. The track's canvas is laid on the picture's
// 1920 × 1080.

import { CanvasSource, Container, Sprite, Texture } from 'pixi.js'
import { linesAt, opacityAt, positionAt, type Colour, type LyricLine, type LyricSpan, type LyricTrack } from './track'

const WIDTH = 1920
const HEIGHT = 1080
/** A line's canvas has at most this many pixels a side. */
const SIDE_MAX = 4096

/** A stretch of one span on one row of the line. */
type Piece = { span: number; text: string; x: number; width: number }
type Row = { pieces: Piece[]; width: number; ascent: number; descent: number }

const css = ([r, g, b, a]: Colour): string => `rgb(${r} ${g} ${b} / ${a / 255})`
/** Where a line may be broken: after a space, and around every ideograph and kana. */
const WORDS = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uff60]|[^\S\n]+|\n|[^\s\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uff60]+/g

const sameSyllable = (a: LyricSpan, b: LyricSpan): boolean => a.karaoke === b.karaoke && a.from === b.from && a.to === b.to

/** One line on screen. */
class Shown {
  readonly sprite: Sprite
  readonly line: LyricLine
  /** What it takes of the picture's height, for the lines stacked with it. */
  readonly height: number
  private readonly canvas = document.createElement('canvas')
  private readonly pen: CanvasRenderingContext2D
  private readonly source: CanvasSource
  private readonly rows: Row[] = []
  private readonly width: number
  /** The picture's pixels of empty margin around the text, for its border, shadow or box. */
  private readonly pad: number
  private readonly border: number
  private readonly shadow: number
  /** How far each syllable was sung when it was last drawn. */
  private drawn = ''

  constructor(
    line: LyricLine,
    track: LyricTrack,
    private readonly font: string,
    private readonly scale: number,
  ) {
    this.line = line
    const { style } = line
    const [sx, sy] = [WIDTH / track.width, HEIGHT / track.height]
    const pen = this.canvas.getContext('2d')
    if (!pen) throw new Error('no canvas to draw the lyrics on')
    this.pen = pen
    this.scaleX = sx
    this.scaleY = sy
    const room = line.noWrap || line.position ? Infinity : Math.max(1, (track.width - line.marginL - line.marginR) * sx)
    this.lay(room)
    const k = track.scaledBorder ? sy : 1
    this.border = style.outlineWidth * k
    this.shadow = style.borderStyle === 3 ? 0 : style.shadow * k
    this.width = Math.max(1, ...this.rows.map((row) => row.width))
    this.height = this.rows.reduce((sum, row) => sum + row.ascent + row.descent, 0)
    this.pad = Math.ceil(this.border + this.shadow) + 4
    const fit = Math.min(scale, SIDE_MAX / (this.width + 2 * this.pad), SIDE_MAX / (this.height + 2 * this.pad))
    this.canvas.width = Math.ceil((this.width + 2 * this.pad) * fit)
    this.canvas.height = Math.ceil((this.height + 2 * this.pad) * fit)
    this.source = new CanvasSource({ resource: this.canvas, resolution: 1, scaleMode: 'linear' })
    this.sprite = new Sprite(new Texture({ source: this.source }))
    this.fit = fit
  }

  private readonly scaleX: number
  private readonly scaleY: number
  private readonly fit: number

  /** Sets the pen for a span. */
  private take(span: LyricSpan): void {
    this.pen.font = `${span.italic ? 'italic ' : ''}500 ${Math.max(1, span.fontSize * this.scaleY)}px ${this.font}`
    if ('letterSpacing' in this.pen) this.pen.letterSpacing = `${span.spacing * this.scaleX}px`
  }

  /** Breaks the line into rows no wider than `room`. */
  private lay(room: number): void {
    const { spans } = this.line
    let pieces: Piece[] = []
    let x = 0
    const end = () => {
      // The space a row is broken at does not count.
      const last = pieces[pieces.length - 1]
      if (last && room !== Infinity) {
        const text = last.text.trimEnd()
        this.take(spans[last.span])
        const width = this.pen.measureText(text).width
        x -= last.width - width
        Object.assign(last, { text, width })
      }
      const sizes = pieces.length > 0 ? pieces.map((piece) => spans[piece.span]) : [spans[0]]
      let [ascent, descent] = [0, 0]
      for (const span of sizes) {
        this.take(span)
        const box = this.pen.measureText('あg')
        ascent = Math.max(ascent, box.fontBoundingBoxAscent)
        descent = Math.max(descent, box.fontBoundingBoxDescent)
      }
      this.rows.push({ pieces, width: x, ascent, descent })
      pieces = []
      x = 0
    }
    spans.forEach((span, index) => {
      this.take(span)
      for (const [word] of span.text.matchAll(WORDS)) {
        if (word === '\n') {
          end()
          this.take(span)
          continue
        }
        let last: Piece | undefined = pieces[pieces.length - 1]
        const joined = last?.span === index ? last : undefined
        const wide = joined ? this.pen.measureText(joined.text + word.trimEnd()).width - joined.width : this.pen.measureText(word.trimEnd()).width
        if (x > 0 && x + wide > room) {
          end()
          this.take(span)
          last = undefined
          if (!word.trim()) continue
        }
        if (last?.span === index) {
          // Measured with what is before it, as it is drawn.
          const width = this.pen.measureText(last.text + word).width
          x += width - last.width
          last.text += word
          last.width = width
        } else {
          const { width } = this.pen.measureText(word)
          pieces.push({ span: index, text: word, x, width })
          x += width
        }
      }
    })
    end()
  }

  /** What of each syllable is sung at `t` seconds into the line, 0–1. */
  private sung(span: LyricSpan, t: number): number {
    if (span.karaoke === 'none') return 1
    if (span.karaoke === 'fill' || span.to <= span.from) return t >= span.from ? 1 : 0
    return Math.min(Math.max((t - span.from) / (span.to - span.from), 0), 1)
  }

  /** Draws it as it is at a song time, if that is not how it is drawn already. */
  draw(time: number): void {
    const { line, pen, rows, pad, border, shadow, fit } = this
    const { spans, style } = line
    const sung = spans.map((span) => this.sung(span, time - line.start))
    // (A sweep moves in steps too small to see.)
    const key = sung.map((part) => Math.round(part * 500)).join()
    if (key === this.drawn) return
    this.drawn = key
    pen.setTransform(1, 0, 0, 1, 0, 0)
    pen.clearRect(0, 0, this.canvas.width, this.canvas.height)
    pen.setTransform(fit, 0, 0, fit, pad * fit, pad * fit)
    pen.textBaseline = 'alphabetic'
    pen.lineJoin = 'round'
    const across = (line.alignment - 1) % 3
    const placed: { piece: Piece; x: number; y: number; row: Row }[] = []
    let top = 0
    for (const row of rows) {
      const left = ((this.width - row.width) * across) / 2
      for (const piece of row.pieces) placed.push({ piece, x: left + piece.x, y: top + row.ascent, row })
      top += row.ascent + row.descent
    }
    const boxed = style.borderStyle === 3
    const all = (paint: (text: string, x: number, y: number, span: LyricSpan) => void) => {
      for (const { piece, x, y } of placed) {
        this.take(spans[piece.span])
        paint(piece.text, x, y, spans[piece.span])
      }
    }
    if (boxed) {
      pen.fillStyle = css(style.outline)
      pen.fillRect(-border, -border, this.width + 2 * border, this.height + 2 * border)
    } else {
      pen.lineWidth = border * 2
      if (shadow > 0) {
        pen.fillStyle = pen.strokeStyle = css(style.back)
        all((text, x, y) => {
          if (border > 0) pen.strokeText(text, x + shadow, y + shadow)
          pen.fillText(text, x + shadow, y + shadow)
        })
      }
      if (border > 0) {
        pen.strokeStyle = css(style.outline)
        all((text, x, y) => pen.strokeText(text, x, y))
      }
    }
    const fill = ({ piece, x, y }: (typeof placed)[number], colour: Colour) => {
      const span = spans[piece.span]
      this.take(span)
      pen.fillStyle = css(colour)
      pen.fillText(piece.text, x, y)
      const size = span.fontSize * this.scaleY
      if (span.underline) pen.fillRect(x, y + size * 0.1, piece.width, size * 0.06)
      if (span.strikeOut) pen.fillRect(x, y - size * 0.32, piece.width, size * 0.06)
    }
    for (const place of placed) {
      const part = sung[place.piece.span]
      const span = spans[place.piece.span]
      fill(place, part >= 1 ? span.primary : span.secondary)
      if (part <= 0 || part >= 1) continue
      // The spans of one syllable are swept as one.
      const syllable = placed.filter((other) => sameSyllable(spans[other.piece.span], span))
      const left = Math.min(...syllable.map((other) => other.x))
      const right = Math.max(...syllable.map((other) => other.x + other.piece.width))
      pen.save()
      pen.beginPath()
      pen.rect(left, place.y - place.row.ascent, (right - left) * part, place.row.ascent + place.row.descent)
      pen.clip()
      fill(place, span.primary)
      pen.restore()
    }
    this.source.update()
  }

  /** Puts it with its anchor (left, centre or right; bottom, middle or top) at a place of the picture. */
  place(x: number, y: number, opacity: number): void {
    const { style, alignment } = this.line
    const across = (alignment - 1) % 3
    const up = Math.floor((alignment - 1) / 3)
    const stretch = style.scaleY > 0 && style.scaleX > 0 ? style.scaleX / style.scaleY : 1
    this.sprite.scale.set(stretch / this.fit, 1 / this.fit)
    this.sprite.position.set(x - ((this.width * across) / 2 + this.pad) * stretch, y - (up === 0 ? this.height : up === 1 ? this.height / 2 : 0) - this.pad)
    this.sprite.alpha = opacity
  }

  get remade(): number {
    return this.scale
  }

  destroy(): void {
    this.sprite.destroy({ texture: true, textureSource: true })
  }
}

export class LyricsFigure {
  readonly view = new Container()
  private readonly rows = new Map<LyricLine, Shown>()
  private fontHere = false

  /** `font`: a CSS font-family value; `ratio`: the renderer's pixels to a logical pixel of the stage. */
  constructor(
    readonly track: LyricTrack,
    private font: string | undefined,
    private readonly fallback: string,
    private readonly ratio: () => number,
  ) {
    this.setFont(font)
  }

  /** Writes them in another font (a CSS font-family value), in the plain one until it is there. */
  setFont(font: string | undefined): void {
    this.font = font
    this.fontHere = false
    this.clear()
    void this.fontsLoaded().then(() => {
      if (this.font !== font) return
      this.fontHere = true
      this.clear()
    })
  }

  /** Resolves once the page's font for them is there, or could not be had. */
  async fontsLoaded(): Promise<void> {
    if (!this.font) return
    const sample = [...new Set(this.track.lines.flatMap((line) => line.spans.flatMap((span) => [...span.text])))].join('')
    try {
      await document.fonts.load(`500 56px ${this.font}`, sample)
    } catch {
      // Not a font-family value, or not to be had: the plain one is used.
    }
  }

  /** The lines at a song time. */
  draw(time: number): void {
    const { track, rows, view } = this
    const shown = linesAt(track, time)
    const matrix = view.worldTransform
    const size = Math.hypot(matrix.a, matrix.b) * this.ratio()
    // Sharp at the size it is seen at, in steps so that a window being dragged does not remake it all the time.
    const scale = Math.min(Math.max(Math.ceil((size > 0 && Number.isFinite(size) ? size : 1) * 4) / 4, 0.25), 4)
    for (const [line, row] of rows) {
      if (shown.includes(line) && row.remade === scale) continue
      row.destroy()
      rows.delete(line)
    }
    const font = this.font && this.fontHere ? `${this.font}, ${this.fallback}` : this.fallback
    for (const line of shown) if (!rows.has(line)) rows.set(line, new Shown(line, track, font, scale))
    // Lines placed by \pos or \move go there; the others take their alignment's place, a later line
    // in the same place going above (at the bottom) or below (at the top) the ones already there.
    const taken = new Map<number, number>()
    const [sx, sy] = [WIDTH / track.width, HEIGHT / track.height]
    for (const line of [...shown].sort((a, b) => a.start - b.start || a.order - b.order)) {
      const row = rows.get(line)
      if (!row) continue
      const opacity = opacityAt(line, time)
      const position = positionAt(line, time)
      if (position) row.place(position.x * sx, position.y * sy, opacity)
      else {
        const { alignment, marginL, marginR, marginV } = line
        const across = (alignment - 1) % 3
        const up = Math.floor((alignment - 1) / 3)
        const x = across === 0 ? marginL : across === 1 ? (marginL + track.width - marginR) / 2 : track.width - marginR
        const below = taken.get(alignment) ?? 0
        const y = up === 0 ? (track.height - marginV) * sy - below : up === 1 ? HEIGHT / 2 : marginV * sy + below
        if (up !== 1) taken.set(alignment, below + row.height)
        row.place(x * sx, y, opacity)
      }
      row.draw(time)
    }
    shown.forEach((line, i) => {
      const sprite = rows.get(line)?.sprite
      if (sprite && view.children[i] !== sprite) view.addChildAt(sprite, i)
    })
  }

  private clear(): void {
    for (const row of this.rows.values()) row.destroy()
    this.rows.clear()
  }

  destroy(): void {
    this.clear()
    this.view.destroy({ children: true })
  }
}
