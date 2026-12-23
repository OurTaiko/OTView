// What the play has the Don do (src/engine/don/driver.ts), told by a body that only writes it down.

import { describe, expect, it } from 'vitest'
import { DonDriver } from '../src/engine/don/driver'
import type { DonState } from '../src/engine/don'

const KUSUDAMA = 9
const at = (time: number, ballBroken = false): DonState => ({ time, beat: time * 2, bpm: 120, gogo: false, clear: false, full: false, combo: 0, ballBroken })

function driver() {
  const asked: string[] = []
  const made = new DonDriver({ setAnim: (motion) => asked.push(motion), setTint() {}, stand() {}, isBalloonResult: false })
  made.reset(at(0))
  /** What it was asked since the last time. */
  return { driver: made, told: () => asked.splice(0) }
}
const hit = (popped = false) => ({ judgment: 3, missed: false, kind: KUSUDAMA, popped, end: 4 })

describe('the Don at a kusudama', () => {
  it('lowers its arms when the other seat breaks the ball, once', () => {
    const { driver: don, told } = driver()
    told()
    don.judged(hit(), at(1))
    don.judged(hit(), at(1.1))
    don.update(at(1.1))
    expect(told()).toEqual(['Kusu1PNoBeat', 'Kusu1PIn', 'Kusu1PLoop'])
    don.update(at(1.2, true))
    expect(told()).toEqual(['Normal', 'Kusu1PFailure'])
    don.update(at(1.3, true))
    expect(told()).toEqual([])
  })

  it('lowers them once when its own hit breaks it, and when the time is over', () => {
    const own = driver()
    own.told()
    own.driver.judged(hit(true), at(1, true))
    own.driver.update(at(1, true))
    expect(own.told()).toEqual(['Kusu1PNoBeat', 'Kusu1PIn', 'Normal', 'Kusu1PFailure'])
    const late = driver()
    late.driver.judged(hit(), at(1))
    late.driver.update(at(4))
    late.told()
    late.driver.update(at(4.01))
    expect(late.told()).toEqual(['Normal', 'Kusu1PFailure'])
  })
})
