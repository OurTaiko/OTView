// The line reader: TJAParser's `Runtime/TjaLines.cs` without the source positions an editor
// needs. Comments, case and block boundaries are decided here, for the parser and the block
// list alike.

import { eqIgnoreAsciiCase, isWhiteSpace, startsWithIgnoreAsciiCase, trim, upperInvariant } from './text'

export const LineKind = {
  /** `KEY:VALUE` outside a chart block. */
  Header: 0,
  /** `#START`, with its player (`P1`, `P2`) as `value`. */
  Start: 1,
  /** `#END`, or where a block without one ends (`implicit`). */
  End: 2,
  /** A note line or command inside `#START` … `#END`. */
  Body: 3,
  /** Anything else outside a block. */
  Other: 4,
} as const
export type LineKind = (typeof LineKind)[keyof typeof LineKind]

export type TjaLine = {
  kind: LineKind
  text: string
  /** A header's upper-case key. */
  key: string
  /** A header's trimmed value; `#START`'s player. */
  value: string
  implicit: boolean
  /** 1-based line of the file. */
  line: number
}

function asciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
}

/** `#START` in any case, then anything but a letter: `#STARTP1` is another command. */
function isStart(line: string): boolean {
  return startsWithIgnoreAsciiCase(line, '#START') && (line.length === 6 || !asciiLetter(line.charCodeAt(6)))
}

/** `^COURSE\s*:` in any case. */
function isCourseLine(line: string): boolean {
  if (!startsWithIgnoreAsciiCase(line, 'COURSE')) return false
  let i = 6
  while (i < line.length && isWhiteSpace(line.charCodeAt(i))) i++
  return line[i] === ':'
}

function made(kind: LineKind, text: string, line: number, key = '', value = '', implicit = false): TjaLine {
  return { kind, text, key, value, implicit, line }
}

/**
 * The file's meaningful lines: without the BOM, `//` and `/* *\/` comments or surrounding
 * spaces; empty lines are skipped. CRLF and a lone CR end a line as LF does. Every Start gets
 * an End: a block without `#END` ends at the next `COURSE:`, `#START` or the file's end.
 */
export function read(text: string): TjaLine[] {
  const lines: TjaLine[] = []
  let inBlock = false
  const comment = { open: false }
  let number = 0
  let next = 0
  while (next < text.length && text.charCodeAt(next) === 0xfeff) next++
  // The last line is the (maybe empty) text after the final break.
  while (next <= text.length) {
    const start = next
    let end = start
    while (end < text.length) {
      const code = text.charCodeAt(end)
      if (code === 0x0a || code === 0x0d) break
      end++
    }
    if (end >= text.length) next = text.length + 1
    else next = end + (text.charCodeAt(end) === 0x0d && text.charCodeAt(end + 1) === 0x0a ? 2 : 1)
    number++
    const line = uncomment(text.slice(start, end), comment)
    if (line.length === 0) continue
    const starts = isStart(line)
    if (inBlock && (starts || isCourseLine(line))) {
      inBlock = false
      lines.push(made(LineKind.End, '#END', number, '', '', true))
    }
    if (starts) {
      inBlock = true
      lines.push(made(LineKind.Start, line, number, '', upperInvariant(trim(line.slice(6)))))
    } else if (eqIgnoreAsciiCase(line, '#END')) {
      inBlock = false
      lines.push(made(LineKind.End, line, number))
    } else if (inBlock) {
      lines.push(made(LineKind.Body, line, number))
    } else {
      const colon = line.indexOf(':')
      if (colon < 0) lines.push(made(LineKind.Other, line, number))
      else lines.push(made(LineKind.Header, line, number, upperInvariant(trim(line.slice(0, colon))), trim(line.slice(colon + 1))))
    }
  }
  if (inBlock) lines.push(made(LineKind.End, '#END', number, '', '', true))
  return lines
}

/**
 * One line without its comments, trimmed. `//` runs to the end of the line; `/* … *\/` may span
 * lines and leaves a space within a line. Neither can be escaped, so `TITLE:http://…` ends at
 * `http:`, as in OpenTaiko.
 */
function uncomment(line: string, comment: { open: boolean }): string {
  if (!comment.open && !line.includes('/')) return trim(line)
  let kept = ''
  let i = 0
  while (i < line.length) {
    if (comment.open) {
      const close = line.indexOf('*/', i)
      if (close < 0) break
      comment.open = false
      kept += ' '
      i = close + 2
      continue
    }
    const slash = line.indexOf('//', i)
    const block = line.indexOf('/*', i)
    if (block < 0 || (slash >= 0 && slash < block)) {
      kept += line.slice(i, slash < 0 ? line.length : slash)
      break
    }
    kept += line.slice(i, block)
    comment.open = true
    i = block + 2
  }
  return trim(kept)
}
