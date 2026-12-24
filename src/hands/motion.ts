// What each hand does, from the recorded presses alone: which strokes it makes and, at any time,
// how far the stick is raised and between which two places it is. A function of the time, with
// nothing kept from frame to frame: any frame rate, a pause, a seek and a video give the same arms.
//
// The record says the side and the surface of every press, not how the arm moved between them.
// The times and places of the hits are the player's; the rest is made up to look like drumming.
// The numbers it is made with are exported for tools/cabinet/drum-data.ts.

export type Press = { time: number; key: number }

/** Two hits from one swing: on one surface as the stick bounces, or from the rim to the face (kd) or the other way (dk). */
export type Roll = 'same' | 'kd' | 'dk'

/**
 * One hand's stroke. `n` numbers the hand's swings, for the small differences between them;
 * `arm` is how much of it the arm makes: 1 for one on its own, little in a stream, which is
 * played from the wrists. `roll` is set on the second hit of a swing that makes two.
 */
export type Stroke = { time: number; rim: boolean; n: number; arm: number; roll: Roll | null }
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
  /** How much the arm moves with the stick (Stroke's `arm`). */
  arm: number
}

/** One hand cannot strike twice this close together: a don and a ka of one side at once are one stroke. */
export const ONE_STROKE = 0.012
/** The stick's height while the hand waits. */
export const REST = 0.3
/** Strokes closer than this run into each other; further apart the hand comes back to rest. */
export const FLOWING = 0.42
export const DOWN = 0.11
export const RAISE = 0.2
/** The part of a flowing stroke that goes up: the stick bounces off and is brought down harder. */
export const UP_PART = 0.46

/** Hits of the two hands this close together are a stream; at the other, slower pace they are not. */
export const STREAM = 0.17
export const APART = 0.27
/** Hits of the two hands this close together are meant as one. */
export const TOGETHER = 0.025
/** The hits it takes to go over from the arms to the wrists. */
export const SETTLE = 4
/** What the arm still does in a stream. */
export const LEAST_ARM = 0.08

/**
 * How close two hits of one hand are when they are one swing (seconds): on their own, and with
 * another such swing right before or after, which is what the technique looks like.
 * Taken from recorded plays: a bounce is about 40 ms, rim to face 50, face to rim 70, which is
 * the hardest and hardly quicker than the change of hands, so it takes the most to be sure of.
 */
export const ROLLS: Record<Roll, { alone: [number, number]; chained: [number, number] }> = {
  // A game that reads its input once a frame puts quick bounces 17 ms apart; so does a drum that
  // answers twice to one hit, but not swing after swing.
  same: { alone: [0.022, 0.07], chained: [0.014, 0.08] },
  kd: { alone: [0.022, 0.06], chained: [0.022, 0.072] },
  dk: { alone: [0.022, 0.052], chained: [0.022, 0.07] },
}
/** The hands change within this in a chain of rolls. */
export const CHANGE = 0.13
/** How high the stick bounces between a roll's hits, for each second there is for it. */
export const BOUNCE = 2.4
export const HIGHEST_BOUNCE = 0.16
/** How high the stick is thrown back after a hit, in how long, and how long it then takes to come to rest. */
export const REBOUND = { lift: 0.46, up: 0.13, settles: 0.4 }
/** How high a stroke is raised: all the way with `full` seconds for it, never less than `least`. */
export const PEAK = { least: 0.14, full: 0.36, power: 0.8 }
/** The part of a flowing stroke the hand goes over to the next place in: from when, and how much of it. */
export const OVER = { from: 0.08, part: 0.74 }
/** The part of coming down that is left when a hand that waited is over its place. */
export const THERE = 0.3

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
    hand.push({ time, rim: key === 0 || key === 3, n: hand.length, arm: 1, roll: null })
  }
  const line = hands.flatMap((strokes, hand) => strokes.map((stroke) => ({ stroke, hand }))).sort((a, b) => a.stroke.time - b.stroke.time)
  findRolls(line)
  settle(line)
  return hands
}

/** Both hands' strokes in time order. */
type Line = readonly { stroke: Stroke; hand: number }[]

/**
 * Finds the swings that made two hits. The record has the drum's side, not what struck it: two
 * fingers of one hand on a keyboard are a roll too. More hits than two on one side are as many
 * swings of two.
 */
function findRolls(line: Line): void {
  const gap = (i: number) => (line[i] && line[i + 1] ? line[i + 1].stroke.time - line[i].stroke.time : Infinity)
  const same = (i: number) => line[i]?.hand === line[i + 1]?.hand
  const kindOf = (i: number): Roll => (line[i].stroke.rim === line[i + 1].stroke.rim ? 'same' : line[i].stroke.rim ? 'kd' : 'dk')
  /** The hits i and i + 1 can be one swing. */
  const near = (i: number) => {
    if (!line[i + 1] || !same(i)) return false
    const [least, most] = ROLLS[kindOf(i)].chained
    return gap(i) >= least && gap(i) <= most
  }
  /** The first hits of the swings that can be. */
  const swings = new Set<number>()
  for (let i = 0; i < line.length; ) {
    let end = i
    while (near(end)) end++
    // An odd run leaves one hit over: the first with a wider gap after it than the next has, else the last.
    for (; i < end; i += 2) {
      if ((end - i) % 2 === 0 && gap(i) > gap(i + 1)) i++
      swings.add(i)
    }
    i = Math.max(i, end + 1)
  }
  for (const i of swings) {
    const kind = kindOf(i)
    const [least, most] = ROLLS[kind].alone
    const chained = (swings.has(i - 2) && gap(i - 1) < CHANGE) || (swings.has(i + 2) && gap(i + 1) < CHANGE)
    // On its own it is also quicker than the hands change around it.
    const changes = [i - 1, i + 1].filter((k) => !same(k)).map(gap)
    const quick = gap(i) >= least && gap(i) <= most && gap(i) * changes.length <= changes.reduce((sum, one) => sum + one, 0)
    if (!chained && !quick) continue
    line[i + 1].stroke.roll = kind
    line[i + 1].stroke.n = line[i].stroke.n
  }
}

/** Gives every stroke its `arm`: the more of the last few gaps are a stream's, the less. */
function settle(line: Line): void {
  const paces: number[] = []
  let last: Stroke | null = null
  let struck = 0
  let arm = 1
  line.forEach(({ stroke, hand }, i) => {
    // Both hands at once are one hit of the line, and move alike.
    const both = last && hand !== struck && stroke.time - last.time < TOGETHER
    if (!both) {
      const pace = last ? smooth((APART - (stroke.time - last.time)) / (APART - STREAM)) : 0
      paces.push(pace)
      const stream = paces.slice(-SETTLE).reduce((sum, one) => sum + one, 0) / SETTLE
      // A gap ends the stream at once.
      arm = 1 - (1 - LEAST_ARM) * Math.min(stream, pace)
    }
    stroke.arm = arm
    // A roll is one swing; from surface to surface the arm would be far too slow.
    if (stroke.roll) {
      const first = line[i - 1].stroke
      stroke.arm = first.arm = stroke.roll === 'same' ? first.arm : LEAST_ARM
    }
    last = stroke
    struck = hand
  })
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
  return Math.min(1, Math.max(PEAK.least, (gap / PEAK.full) ** PEAK.power))
}

/** Bouncing off the drum and settling to rest, `since` seconds after a hit. */
function rebound(since: number): number {
  const up = 1 - (1 - clamp(since / REBOUND.up)) ** 2
  return up * (REBOUND.lift + (REST - REBOUND.lift) * smooth((since - REBOUND.up) / REBOUND.settles))
}

export function reachAt(strokes: readonly Stroke[], time: number): Reach {
  const i = lastBefore(strokes, time)
  const from = strokes[i] ?? null
  const to = strokes[i + 1] ?? null
  const since = from ? time - from.time : Infinity
  if (!to) return { lift: from ? rebound(since) : REST, from, to, across: 0, arm: from?.arm ?? 1 }
  const gap = from ? to.time - from.time : Infinity
  if (from && to.roll) {
    // Thrown back by the drum, or carried over to the other surface: the hand stays down.
    const u = since / gap
    return { lift: Math.min(HIGHEST_BOUNCE, gap * BOUNCE) * 4 * u * (1 - u), from, to, across: smooth(u), arm: 0 }
  }
  if (from && gap <= FLOWING) {
    const u = since / gap
    const arch = u < UP_PART ? 1 - (1 - u / UP_PART) ** 2 : 1 - ((u - UP_PART) / (1 - UP_PART)) ** 2
    return { lift: peakFor(gap) * arch, from, to, across: smooth((u - OVER.from) / OVER.part), arm: from.arm + (to.arm - from.arm) * smooth(u) }
  }
  const left = to.time - time
  const waiting = from ? rebound(since) : REST
  const raised = left >= DOWN ? waiting + (1 - waiting) * smooth(1 - (left - DOWN) / RAISE) : 1 - (1 - left / DOWN) ** 2
  const across = smooth(1 - (left - DOWN * THERE) / (RAISE + DOWN * (1 - THERE)))
  return { lift: raised, from, to, across, arm: (from?.arm ?? 1) + (to.arm - (from?.arm ?? 1)) * across }
}

/** A number in -1…1 that is always the same for a stroke: no two are struck quite alike. */
export function varied(stroke: Pick<Stroke, 'n'>, hand: number, what: number): number {
  let h = Math.imul(stroke.n + 1, 0x9e3779b1) ^ Math.imul(hand + 1, 0x85ebca6b) ^ Math.imul(what + 1, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h ^= h >>> 13
  return ((h >>> 0) / 0xffffffff) * 2 - 1
}
