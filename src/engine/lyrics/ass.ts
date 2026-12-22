// ASS (v4.00+) and SSA (v4.00) scripts (the game's LyricAss.cs): [Script Info] for the canvas,
// [V4+ Styles] / [V4 Styles], and the Dialogue lines of [Events], read by their Format lines. Fonts
// are the player's, so Fontname, Bold and Encoding are not used.

import { emptyTrack, plainStyle, type LyricStyle, type LyricTrack } from './track'
import { decimal, legacyAlignment, readText, styleColour, whole } from './text'

const STYLE_FORMAT =
  'name,fontname,fontsize,primarycolour,secondarycolour,outlinecolour,backcolour,bold,italic,underline,strikeout,scalex,scaley,spacing,angle,borderstyle,outline,shadow,alignment,marginl,marginr,marginv,encoding'.split(
    ',',
  )
const EVENT_FORMAT = 'layer,start,end,style,name,marginl,marginr,marginv,effect,text'.split(',')

const fields = (value: string): string[] => value.split(',').map((field) => field.trim().toLowerCase())

/** A row by its format's names: the last field takes the rest, commas and all. */
function row(value: string, format: readonly string[]): Map<string, string> {
  const parts = value.split(',')
  const last = Math.max(format.length, 1) - 1
  const values = parts.length > last + 1 ? [...parts.slice(0, last), parts.slice(last).join(',')] : parts
  return new Map(values.map((part, i) => [format[i] ?? '', part]))
}

/** H:MM:SS.CC in seconds, or null. */
function clock(value: string | undefined): number | null {
  const parts = (value ?? '').trim().split(':')
  if (parts.length !== 3) return null
  const [h, m, s] = [whole(parts[0]), whole(parts[1]), decimal(parts[2])]
  return h === null || m === null || s === null ? null : h * 3600 + m * 60 + s
}

/** PlayResX × PlayResY; libass's rule when one or both are missing. */
function canvas(info: ReadonlyMap<string, string>): Pick<LyricTrack, 'width' | 'height' | 'scaledBorder'> {
  const size = (key: string) => Math.max(decimal(info.get(key)) ?? 0, 0)
  let [width, height] = [size('playresx'), size('playresy')]
  if (width === 0 && height === 0) [width, height] = [384, 288]
  else if (height === 0) height = width === 1280 ? 1024 : (width * 3) / 4
  else if (width === 0) width = height === 1024 ? 1280 : (height * 4) / 3
  return { width, height, scaledBorder: info.get('scaledborderandshadow')?.trim().toLowerCase() !== 'no' }
}

function styleOf(values: ReadonlyMap<string, string>, fallback: LyricStyle, ssa: boolean): LyricStyle {
  const style = { ...fallback }
  for (const [field, raw] of values) {
    const value = raw.trim()
    const number = decimal(value)
    if (field === 'name') style.name = value.replace(/^\*+/, '')
    else if (field === 'fontsize') style.fontSize = number ?? style.fontSize
    else if (field === 'primarycolour') style.primary = styleColour(value, style.primary)
    else if (field === 'secondarycolour') style.secondary = styleColour(value, style.secondary)
    else if (field === 'outlinecolour' || field === 'tertiarycolour') style.outline = styleColour(value, style.outline)
    else if (field === 'backcolour') style.back = styleColour(value, style.back)
    else if (field === 'italic') style.italic = (number ?? 0) !== 0
    else if (field === 'underline') style.underline = (number ?? 0) !== 0
    else if (field === 'strikeout') style.strikeOut = (number ?? 0) !== 0
    else if (field === 'scalex') style.scaleX = number ?? 100
    else if (field === 'scaley') style.scaleY = number ?? 100
    else if (field === 'spacing') style.spacing = number ?? 0
    else if (field === 'borderstyle') style.borderStyle = Math.trunc(number ?? 1)
    else if (field === 'outline') style.outlineWidth = Math.max(0, number ?? style.outlineWidth)
    else if (field === 'shadow') style.shadow = Math.max(0, number ?? style.shadow)
    else if (field === 'marginl') style.marginL = number ?? style.marginL
    else if (field === 'marginr') style.marginR = number ?? style.marginR
    else if (field === 'marginv') style.marginV = number ?? style.marginV
    else if (field === 'alignment') {
      const asked = Math.trunc(number ?? 2)
      const alignment = ssa ? legacyAlignment(asked) : asked
      style.alignment = alignment >= 1 && alignment <= 9 ? alignment : 2
    }
  }
  return style
}

export function readAss(text: string): LyricTrack {
  const info = new Map<string, string>()
  const styleRows: Map<string, string>[] = []
  const events: Map<string, string>[] = []
  let section = ''
  let styleFormat = STYLE_FORMAT
  let eventFormat = EVENT_FORMAT
  let ssa = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith(';')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.toLowerCase()
      continue
    }
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trimStart()
    if (section === '[script info]') info.set(key, value)
    else if (section === '[v4+ styles]' || section === '[v4 styles]' || section === '[v4 styles+]') {
      ssa ||= section === '[v4 styles]'
      if (key === 'format') styleFormat = fields(value)
      else if (key === 'style') styleRows.push(row(value, styleFormat))
    } else if (section === '[events]') {
      if (key === 'format') eventFormat = fields(value)
      else if (key === 'dialogue') events.push(row(value, eventFormat))
    }
  }
  const track: LyricTrack = { ...emptyTrack(), ...canvas(info) }
  const wrapStyle = whole(info.get('wrapstyle')) ?? 0
  // Without a style the script's lines take ASS's default (Arial 20 on 384 × 288), scaled.
  const unit = track.height / 288
  const fallback: LyricStyle = {
    ...plainStyle,
    fontSize: 20 * unit,
    outlineWidth: 2 * unit,
    shadow: 2 * unit,
    marginL: 10 * unit,
    marginR: 10 * unit,
    marginV: 10 * unit,
    secondary: [255, 0, 0, 255],
    outline: [0, 0, 0, 255],
    back: [0, 0, 0, 255],
  }
  const styles = new Map<string, LyricStyle>()
  for (const values of styleRows) {
    const style = styleOf(values, fallback, ssa)
    styles.set(style.name.toLowerCase(), style)
  }
  const named = (name: string) => styles.get(name.trim().replace(/^\*+/, '').toLowerCase())
  for (const event of events) {
    const [start, end] = [clock(event.get('start')), clock(event.get('end'))]
    if (start === null || end === null || end <= start) continue
    const style = named(event.get('style') ?? 'Default') ?? named('Default') ?? [...styles.values()][0] ?? fallback
    // An event's margin: 0 keeps the style's.
    const margin = (field: string, own: number) => decimal(event.get(field)) || own
    const line = {
      start,
      end,
      layer: whole(event.get('layer')) ?? 0,
      order: track.lines.length,
      style: { ...style },
      alignment: style.alignment,
      marginL: margin('marginl', style.marginL),
      marginR: margin('marginr', style.marginR),
      marginV: margin('marginv', style.marginV),
      position: null,
      move: null,
      fadeIn: 0,
      fadeOut: 0,
      fade: null,
      noWrap: wrapStyle === 2,
      spans: [],
    }
    readText(line, event.get('text') ?? '', { wrapStyle, named })
    if (line.spans.length > 0) track.lines.push(line)
  }
  return track
}
