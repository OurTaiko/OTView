// OpenTaiko's A and B (手つなぎ), a rewrite of the game's `PartnerNotes.cs`: in two-player play, a
// seat's partner note is drawn holding hands with the other seat's partner notes at the same time.
// They play and score as the big notes they are; only the look changes.

import type { TaikoChart } from 'tjaparser/chart'

/**
 * How far apart in time two seats' partner notes may be and still hold hands: both seats play one
 * file, so the same beat has the same time to the parser's 0.001 ms. Don and ka meet alike, on any
 * route (each is checked when drawn).
 */
export const HAND_MATCH_WINDOW = 0.001

/** For each partner note of `own` that has any, the other seat's partner notes at the same time. */
export function handPartners(own: TaikoChart, other: TaikoChart): Map<number, readonly number[]> {
  const theirs: { time: number; note: number }[] = []
  other.notes.forEach(({ partner, time }, note) => {
    if (partner) theirs.push({ time, note })
  })
  const found = new Map<number, readonly number[]>()
  if (theirs.length === 0) return found
  theirs.sort((a, b) => a.time - b.time)
  own.notes.forEach(({ partner, time }, note) => {
    if (!partner) return
    let low = 0
    let high = theirs.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (theirs[mid].time <= time - HAND_MATCH_WINDOW) low = mid + 1
      else high = mid
    }
    const matches: number[] = []
    for (let k = low; k < theirs.length && theirs[k].time < time + HAND_MATCH_WINDOW; k++) matches.push(theirs[k].note)
    if (matches.length > 0) found.set(note, matches)
  })
  return found
}
