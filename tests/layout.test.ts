// Where each seat's things are on the screen, against the game's scenes: the rectangles of
// Play.Single and Play.Double (OurTaikoPlay 05c0c889) worked out at 1920 by 1080, as the numbers
// here are, and what its views place themselves (SoulGaugeView, NoteArcPath, DonLaneDriver).

import { describe, expect, it } from 'vitest'
import { LANE_TOP, layouts, type Placed } from '../src/engine/layout'
import type { Seat } from '../src/engine/seat'
import { secondPictures } from '../src/engine/skin-files'

const seats = [1, 2] as const
const top = (seat: Seat) => LANE_TOP + layouts[seat].down
const each = <T>(what: (seat: Seat) => T) => seats.map(what)
/** Where it begins from the top of the screen, and whether it is upside down. */
const part = (of: (gauge: (typeof layouts)[1]['gauge']) => Placed) =>
  each((seat) => {
    const { y, flipped } = of(layouts[seat].gauge)
    return [top(seat) + y, flipped]
  })

describe("the seats' layouts", () => {
  it('have the lane, its cover and what is on it where the game has them', () => {
    expect(each(top)).toEqual([276, 540])
    expect(each((seat) => top(seat) + layouts[seat].difficulty)).toEqual([346, 638])
    expect(each((seat) => [top(seat) + layouts[seat].scoreCover.y, layouts[seat].scoreCover.flipped])).toEqual([[288, false], [747, true]])
    expect(each((seat) => top(seat) + layouts[seat].score)).toEqual([281.5, 740.5])
    expect(each((seat) => top(seat) + layouts[seat].added)).toEqual([281.5, 851.5])
    expect(each((seat) => layouts[seat].plate.map((at, i) => at + i * top(seat)))).toEqual([[-44, 437], [-44, 547]])
    expect(each((seat) => top(seat) + layouts[seat].rank)).toEqual([158, 922])
  })

  it('have what comes up over the play where the game has it', () => {
    expect(each((seat) => top(seat) + layouts[seat].rollBubble)).toEqual([5, 833])
    expect(each((seat) => top(seat) + layouts[seat].rollNumber)).toEqual([61, 889])
    // The balloon is at 195 over 1P's lane, the scroll of the combo called out at 12.
    expect(each((seat) => 195 + layouts[seat].down + layouts[seat].balloon)).toEqual([195, 639])
    expect(each((seat) => 12 + layouts[seat].down + layouts[seat].called)).toEqual([12, 840])
    // (The middle of a text of 60.)
    expect(each((seat) => top(seat) + layouts[seat].timing - layouts[1].timing + 210 - LANE_TOP)).toEqual([210, 810])
  })

  it('have the gauge over 1P\'s lane, and under 2P\'s upside down but for what fades in', () => {
    expect(part((gauge) => gauge.empty)).toEqual([[204, false], [792, true]])
    expect(part((gauge) => gauge.red)).toEqual([[249, false], [798, false]])
    expect(part((gauge) => gauge.redFade)).toEqual([[249, false], [798, false]])
    expect(part((gauge) => gauge.cap)).toEqual([[213, false], [795, true]])
    expect(part((gauge) => gauge.upper)).toEqual([[216, false], [830, true]])
    expect(part((gauge) => gauge.lower)).toEqual([[250, false], [798, false]])
    expect(part((gauge) => gauge.rainbow)).toEqual([[209, false], [793, true]])
    expect(part((gauge) => gauge.goldFade)).toEqual([[216, false], [798, false]])
    expect(part((gauge) => gauge.ticks)).toEqual([[216, false], [797, true]])
    expect(each((seat) => top(seat) + layouts[seat].gauge.label)).toEqual([202, 814])
    expect(each((seat) => top(seat) + layouts[seat].gauge.soul)).toEqual([202, 790])
    expect(each((seat) => top(seat) + layouts[seat].gauge.fire)).toEqual([203, 791])
  })

  it('send the notes to the soul, 2P\'s by way of below', () => {
    expect(layouts[1].arc).toEqual({ from: [618, 110], leave: [196.8, -474.8], arrive: [-300.4, -419.3], to: [1834, -30] })
    expect(layouts[2].arc).toEqual({ from: [618, 110], leave: [178.5, 486.4], arrive: [-314.9, 414.3], to: [1834, 294] })
    expect(each((seat) => layouts[seat].landed)).toEqual([[1834, -30], [1834, 300]])
    expect(each((seat) => layouts[seat].armsUp)).toEqual([false, true])
  })

  it('stand the Dons where the game does', () => {
    const feet = (of: 'don' | 'donHolding') => each((seat) => layouts[seat][of].map((at, i) => at + i * top(seat)))
    expect(feet('don')).toEqual([[248, 305], [240, 1098]])
    expect(feet('donHolding')).toEqual([[615, 456], [615, 900]])
  })

  it('have pictures of their own', () => {
    const { cover, calledScroll, calledDigits, gauge } = layouts[2]
    const own = [cover, calledScroll, calledDigits, gauge.empty.picture, gauge.red.picture, gauge.redFade.picture]
    expect(own).toEqual(['lane/2p_lane_cover.png', 'combo/announce_bg_2p.png', 'combo/announce_digit_2p.png', 'gauge/2p_unfilled.png', 'gauge/2p_bar.png', 'gauge/2p_bar_fade.png'])
    expect([...secondPictures].sort()).toEqual([...own].sort())
    // The sprite cut from that picture, which the game stretches over the whole of its box.
    expect(each((seat) => layouts[seat].calledScrollPart)).toEqual([[0, 0, 560, 240], [38, 9, 492, 219]])
  })
})
