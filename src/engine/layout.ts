// Where the game has each seat's things, in its 1920×1080 layout. A seat's lane is drawn in the 1P
// lane's place, as the core gives it, and its layers are moved down by `down`. What stands
// elsewhere about 2P's lane than about 1P's, or is another picture, is in this table and nowhere
// else: the lanes, the effects, the gauge, the Dons and the plates are the same code for both.
//
// The numbers are the game's scenes' (Play.Single, Play.Double) and what its views place
// themselves; `y` is from the top edge of the seat's own lane, down.

import type { Seat } from './seat'

export const DESIGN_W = 1920
export const DESIGN_H = 1080
/** 1P's lane. */
export const LANE_TOP = 276
export const LANE_HEIGHT = 264
export const LANE_LEFT = 498

/**
 * The lanes framed alone, of a play of one and of two: the rows they cannot do without (the upper
 * gauge to the lane's foot, or to the lower gauge's), and where those end.
 */
export const framings = { 1: { rows: 360, foot: 560 }, 2: { rows: 692, foot: 892 } } as const

/** A picture by its top edge; `flipped`: upside down in the same place. */
export type Placed = { y: number; flipped: boolean }

/** A way from the judge to the soul (NoteArcPath): a cubic whose two handles are from its ends. */
export type ArcPath = {
  from: readonly [number, number]
  leave: readonly [number, number]
  arrive: readonly [number, number]
  to: readonly [number, number]
}

export type SeatLayout = {
  /** How far below 1P's lane this one is. */
  down: number
  cover: string
  difficulty: number
  scoreCover: Placed
  score: number
  /** The points just added, before they move. */
  added: number
  rollBubble: number
  rollNumber: number
  /** How far the balloon with its counter is moved from 1P's place in the lane. */
  balloon: number
  /** The combo called out: how far it is moved, and its scroll and digits. */
  called: number
  calledScroll: string
  /** The part of that picture that is drawn: x, y, width, height. */
  calledScrollPart: readonly [number, number, number, number]
  calledDigits: string
  timing: number
  rank: number
  plate: readonly [number, number]
  /** Where the Don's feet are: beside the lane, and holding a balloon. */
  don: readonly [number, number]
  donHolding: readonly [number, number]
  arc: ArcPath
  /** The middle of the burst where a note landed. */
  landed: readonly [number, number]
  /** The arms of a partner note reach down to the other lane, or up. */
  armsUp: boolean
  gauge: {
    empty: Placed & { picture: string }
    red: Placed & { picture: string }
    redFade: Placed & { picture: string }
    cap: Placed
    upper: Placed
    lower: Placed
    rainbow: Placed
    /** The cell fading in at the clear cell and after it. */
    goldFade: Placed
    ticks: Placed
    label: number
    soul: number
    /** The middle of the soul's fire. */
    fire: number
  }
}

const up = (y: number): Placed => ({ y, flipped: false })
const over = (y: number): Placed => ({ y, flipped: true })

export const layouts: Readonly<Record<Seat, SeatLayout>> = {
  1: {
    down: 0,
    cover: 'lane/1p_lane_cover.png',
    difficulty: 70,
    scoreCover: up(12),
    score: 5.5,
    added: 5.5,
    rollBubble: -271,
    rollNumber: -215,
    balloon: 0,
    called: 0,
    calledScroll: 'combo/announce_bg_1p.png',
    calledScrollPart: [0, 0, 560, 240],
    calledDigits: 'combo/announce_digit_1p.png',
    timing: -59,
    rank: -118,
    plate: [-44, 161],
    don: [248, 29],
    donHolding: [615, 180],
    arc: { from: [618, 110], leave: [196.8, -474.8], arrive: [-300.4, -419.3], to: [1834, -30] },
    landed: [1834, -30],
    armsUp: false,
    gauge: {
      empty: { ...up(-72), picture: 'gauge/1p_unfilled.png' },
      red: { ...up(-27), picture: 'gauge/1p_bar.png' },
      redFade: { ...up(-27), picture: 'gauge/1p_bar_fade.png' },
      cap: up(-63),
      upper: up(-60),
      lower: up(-26),
      rainbow: up(-67),
      goldFade: up(-60),
      ticks: up(-60),
      label: -74,
      soul: -74,
      fire: -73,
    },
  },
  // 2P's gauge is under its lane, 1P's upside down; what is written on it is not, and neither is
  // the cell fading in, as the game has it.
  2: {
    down: LANE_HEIGHT,
    cover: 'lane/2p_lane_cover.png',
    difficulty: 98,
    scoreCover: over(207),
    score: 200.5,
    added: 311.5,
    rollBubble: 293,
    rollNumber: 349,
    balloon: 180,
    called: 564,
    calledScroll: 'combo/announce_bg_2p.png',
    calledScrollPart: [38, 9, 492, 219],
    calledDigits: 'combo/announce_digit_2p.png',
    timing: 277,
    rank: 382,
    plate: [-44, 7],
    don: [240, 558],
    donHolding: [615, 360],
    arc: { from: [618, 110], leave: [178.5, 486.4], arrive: [-314.9, 414.3], to: [1834, 294] },
    landed: [1834, 300],
    armsUp: true,
    gauge: {
      empty: { ...over(252), picture: 'gauge/2p_unfilled.png' },
      red: { ...up(258), picture: 'gauge/2p_bar.png' },
      redFade: { ...up(258), picture: 'gauge/2p_bar_fade.png' },
      cap: over(255),
      upper: over(290),
      lower: up(258),
      rainbow: over(253),
      goldFade: up(258),
      ticks: over(257),
      label: 274,
      soul: 250,
      fire: 251,
    },
  },
}
