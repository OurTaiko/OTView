// A song's lyrics as they are drawn (the game's LyricTrack.cs): the lines of its LYRICS files on
// the song's clock, laid out on a canvas of width × height pixels (an ASS script's PlayResX ×
// PlayResY; 1920 × 1080 for the timed-text formats).

/** Red, green, blue and how opaque, 0–255 each. */
export type Colour = readonly [number, number, number, number]

/**
 * How a span of a karaoke line turns from its secondary colour to its primary one: at once (ASS \k
 * and \ko) or sweeping across (\kf, \K, and the word times of LRC and WebVTT).
 */
export type Karaoke = 'none' | 'fill' | 'sweep'

/**
 * An ASS style, or the one the timed-text formats are drawn in. Sizes and margins are in the
 * track's own pixels.
 */
export type LyricStyle = {
  name: string
  fontSize: number
  /** The text, and a karaoke syllable once sung; one not yet sung; the border; the shadow. */
  primary: Colour
  secondary: Colour
  outline: Colour
  back: Colour
  italic: boolean
  underline: boolean
  strikeOut: boolean
  scaleX: number
  scaleY: number
  spacing: number
  /** 1: outline and shadow; 3: an opaque box behind the text. */
  borderStyle: number
  outlineWidth: number
  shadow: number
  /** As the number pad: 1–3 bottom, 4–6 middle, 7–9 top; left, centre, right. */
  alignment: number
  marginL: number
  marginR: number
  marginV: number
}

/** The style of the timed-text formats: the game's lyrics, white in a blue border. */
export const plainStyle: Readonly<LyricStyle> = {
  name: 'Default',
  fontSize: 56,
  primary: [255, 255, 255, 255],
  secondary: [176, 196, 230, 255],
  outline: [0, 64, 200, 255],
  back: [0, 0, 0, 128],
  italic: false,
  underline: false,
  strikeOut: false,
  scaleX: 100,
  scaleY: 100,
  spacing: 0,
  borderStyle: 1,
  outlineWidth: 4,
  shadow: 0,
  alignment: 2,
  marginL: 40,
  marginR: 40,
  marginV: 48,
}

/** A run of a line drawn the same way; its text has '\n' for a forced line break. */
export type LyricSpan = {
  text: string
  primary: Colour
  secondary: Colour
  fontSize: number
  spacing: number
  italic: boolean
  underline: boolean
  strikeOut: boolean
  karaoke: Karaoke
  /** The syllable it belongs to: its start and end, seconds after the line's start. */
  from: number
  to: number
}

export type Point = { x: number; y: number }

/** One subtitle: its time (seconds from the song's start), where it goes and its spans. */
export type LyricLine = {
  start: number
  end: number
  layer: number
  /** The order the file wrote it in: the later of two lines in the same place goes above. */
  order: number
  /** Its own: border, shadow and box are the line's, whatever its spans say. */
  style: LyricStyle
  alignment: number
  marginL: number
  marginR: number
  marginV: number
  /** \pos, or where \move starts (track pixels); null: laid out by its alignment and margins. */
  position: Point | null
  /** Where \move ends, and its times in seconds after the start (`to` 0: the whole line). */
  move: (Point & { from: number; to: number }) | null
  /** \fad, seconds. */
  fadeIn: number
  fadeOut: number
  /** \fade: three alphas (0 opaque … 255 clear) and the four times between them. */
  fade: { alphas: [number, number, number]; times: [number, number, number, number] } | null
  /** WrapStyle 2: broken only where it says. */
  noWrap: boolean
  spans: LyricSpan[]
}

export type LyricTrack = {
  width: number
  height: number
  /** Whether borders and shadows scale with the canvas; a script may say no, and then they are in the picture's pixels. */
  scaledBorder: boolean
  lines: LyricLine[]
}

export function emptyTrack(): LyricTrack {
  return { width: 1920, height: 1080, scaledBorder: true, lines: [] }
}

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1)

/** The lines shown at a time, in drawing order (layer, then the file's order). */
export function linesAt(track: LyricTrack, time: number): LyricLine[] {
  return track.lines.filter((line) => time >= line.start && time < line.end).sort((a, b) => a.layer - b.layer || a.order - b.order)
}

/** How opaque a line is at a time: its fades, 0–1. */
export function opacityAt(line: LyricLine, time: number): number {
  const t = time - line.start
  if (line.fade) {
    const [first, middle, last] = line.fade.alphas
    const [t0, t1, t2, t3] = line.fade.times
    const between = (a: number, b: number, f: number) => Math.round(a + (b - a) * clamp01(f))
    const alpha = t < t0 ? first : t < t1 ? between(first, middle, (t - t0) / (t1 - t0)) : t < t2 ? middle : t < t3 ? between(middle, last, (t - t2) / (t3 - t2)) : last
    return 1 - Math.min(Math.max(alpha, 0), 255) / 255
  }
  const left = line.end - line.start - t
  let opacity = 1
  if (line.fadeIn > 0 && t < line.fadeIn) opacity = t / line.fadeIn
  if (line.fadeOut > 0 && left < line.fadeOut) opacity = Math.min(opacity, left / line.fadeOut)
  return clamp01(opacity)
}

/** Where \pos or \move puts the line's anchor at a time (track pixels), or null. */
export function positionAt(line: LyricLine, time: number): Point | null {
  const { position, move } = line
  if (!position || !move) return position
  const to = move.to > move.from ? move.to : line.end - line.start
  const f = to > move.from ? clamp01((time - line.start - move.from) / (to - move.from)) : 1
  return { x: position.x + (move.x - position.x) * f, y: position.y + (move.y - position.y) * f }
}

/**
 * Several files (`LYRICS:a,b`) are played together on one canvas: the first file's, the others'
 * lines scaled onto it.
 */
export function mergeTracks(tracks: readonly LyricTrack[]): LyricTrack {
  if (tracks.length === 0) return emptyTrack()
  const [first] = tracks
  const lines: LyricLine[] = []
  for (const track of tracks) {
    const sx = first.width / track.width
    const sy = first.height / track.height
    for (const line of track.lines) lines.push({ ...(sx === 1 && sy === 1 ? line : scaled(line, sx, sy)), order: lines.length })
  }
  return { ...first, lines }
}

function scaled(line: LyricLine, sx: number, sy: number): LyricLine {
  const { style, position, move } = line
  return {
    ...line,
    style: { ...style, fontSize: style.fontSize * sy, outlineWidth: style.outlineWidth * sy, shadow: style.shadow * sy, spacing: style.spacing * sx },
    marginL: line.marginL * sx,
    marginR: line.marginR * sx,
    marginV: line.marginV * sy,
    position: position && { x: position.x * sx, y: position.y * sy },
    move: move && { ...move, x: move.x * sx, y: move.y * sy },
    spans: line.spans.map((span) => ({ ...span, fontSize: span.fontSize * sy, spacing: span.spacing * sx })),
  }
}
