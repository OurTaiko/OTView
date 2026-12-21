// What each hand does, from the recorded presses alone: which strokes it makes and, at any time,
// how far the stick is raised and between which two places it is. A function of the time, with
// nothing kept from frame to frame: any frame rate, a pause, a seek and a video give the same arms.
//
// The record says the side and the surface of every press, not how the arm moved between them.
// The times and places of the hits are the player's; the rest is made up to look like drumming.

export type Press = { time: number; key: number }

/** One hand's stroke. `n` numbers the hand's strokes, for the small differences between them. */
export type Stroke = { time: number; rim: boolean; n: number }
/** Left, right. */
export type Strokes = readonly [Stroke[], Stroke[]]

/** A stick at a time. */
export type Reach = {
  /** 0 as it touches the drum, 1 at the top of a full stroke. */
  lift: number
  /** The stroke it comes from and the one it goes to; null before the first and after the last. */
  from: Stroke | null
  to: Stroke | null
  /** How far it is from the one's place to the other's, 0–1. */
  across: number
}

/** One hand cannot strike twice this close together: a don and a ka of one side at once are one stroke. */
const ONE_STROKE = 0.012
/** The stick's height while the hand waits. */
const REST = 0.3
/** Strokes closer than this run into each other; further apart the hand comes back to rest. */
const FLOWING = 0.42
const DOWN = 0.11
const RAISE = 0.2
/** The part of a flowing stroke that goes up: the stick bounces off and is brought down harder. */
const UP_PART = 0.46

const clamp = (n: number) => Math.min(Math.max(n, 0), 1)
const smooth = (n: number) => {
  const t = clamp(n)
  return t * t * (3 - 2 * t)
}

/**
 * The strokes of each hand, in time order. A record can go back in time by a little (the game's
 * clock is corrected as it plays); hits at one time stay in the order recorded.
 */
export function strokesOf(presses: readonly Press[]): Strokes {
  const hands: [Stroke[], Stroke[]] = [[], []]
  const ordered = presses.map((press, order) => ({ ...press, order })).sort((a, b) => a.time - b.time || a.order - b.order)
  for (const { time, key } of ordered) {
    const hand = hands[key >= 2 ? 1 : 0]
    const last = hand[hand.length - 1]
    if (last && time - last.time < ONE_STROKE) continue
    hand.push({ time, rim: key === 0 || key === 3, n: hand.length })
  }
  return hands
}

/** The index of the last item at or before a time, -1 before all. */
export function lastBefore(items: readonly { time: number }[], time: number): number {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (items[middle].time <= time) low = middle + 1
    else high = middle
  }
  return low - 1
}

/** How high a stroke is raised, by the time there is for it. */
export function peakFor(gap: number): number {
  return Math.min(1, Math.max(0.14, (gap / 0.36) ** 0.8))
}

/** Bouncing off the drum and settling to rest, `since` seconds after a hit. */
function rebound(since: number): number {
  const up = 1 - (1 - clamp(since / 0.13)) ** 2
  return up * (0.46 + (REST - 0.46) * smooth((since - 0.13) / 0.4))
}

export function reachAt(strokes: readonly Stroke[], time: number): Reach {
  const i = lastBefore(strokes, time)
  const from = strokes[i] ?? null
  const to = strokes[i + 1] ?? null
  const since = from ? time - from.time : Infinity
  if (!to) return { lift: from ? rebound(since) : REST, from, to, across: 0 }
  const gap = from ? to.time - from.time : Infinity
  if (from && gap <= FLOWING) {
    const u = since / gap
    const arch = u < UP_PART ? 1 - (1 - u / UP_PART) ** 2 : 1 - ((u - UP_PART) / (1 - UP_PART)) ** 2
    return { lift: peakFor(gap) * arch, from, to, across: smooth((u - 0.08) / 0.74) }
  }
  const left = to.time - time
  const waiting = from ? rebound(since) : REST
  const raised = left >= DOWN ? waiting + (1 - waiting) * smooth(1 - (left - DOWN) / RAISE) : 1 - (1 - left / DOWN) ** 2
  return { lift: raised, from, to, across: smooth(1 - (left - DOWN * 0.3) / (RAISE + DOWN * 0.7)) }
}

/** A number in -1…1 that is always the same for a stroke: no two are struck quite alike. */
export function varied(stroke: Stroke, hand: number, what: number): number {
  let h = Math.imul(stroke.n + 1, 0x9e3779b1) ^ Math.imul(hand + 1, 0x85ebca6b) ^ Math.imul(what + 1, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h ^= h >>> 13
  return ((h >>> 0) / 0xffffffff) * 2 - 1
}
