// The soul gauge (the game's `SoulGauge.cs` and `SoulGaugeRules.cs`): OpenTaiko's normal gauge,
// every route with its own increments from that route's note count, worked out in single
// precision as OpenTaiko does, the gauge a 0–100 value rounded to five decimals after each
// judgment.

import type { BranchRoute } from 'tjaparser/chart'
import { roundDigits } from 'tjaparser/number'
import { TjaError } from 'tjaparser/parser'

export const MAXIMUM_POINTS = 10000
const POINTS_EPSILON = 1e-6
/** A mine hit: four percent off, whatever the course and route. */
const MINE_DAMAGE = 4

/** Single precision: an operation on two floats, rounded once to float, is the float operation. */
const f32 = Math.fround

/**
 * What a chart's course and stars decide: how fast the gauge fills (the share of a route's notes
 * that, all 良, fill it, in percent), what a 不可 costs in 良 increments, and where it clears.
 */
type Rules = { gaugeRate: number; damageRate: number; clearPoints: number }

function rulesOf(course: string, level: number): Rules {
  let difficulty: number
  switch (course.toLowerCase()) {
    case 'easy':
      difficulty = 0
      break
    case 'normal':
      difficulty = 1
      break
    case 'hard':
      difficulty = 2
      break
    case 'oni':
    case 'edit':
      difficulty = 3
      break
    default:
      throw new TjaError('notSupported', `Unsupported soul gauge course: ${course}`)
  }
  // An absent or zero LEVEL clears as Oni does.
  const clearPoints = level === 0 || difficulty === 3 ? 8000 : difficulty === 0 ? 6000 : 7000
  // ★0–7 and ★8 forgive misses, ★9 and above do not.
  const stars = Math.max(level, 0)
  if (stars <= 7) return { gaugeRate: f32(70.7), damageRate: f32(0.625), clearPoints }
  if (stars === 8) return { gaugeRate: f32(70), damageRate: f32(0.625), clearPoints }
  return { gaugeRate: f32(75), damageRate: f32(2), clearPoints }
}

export class SoulGauge {
  /** The gauge, 0–100. */
  private filled = 0
  /** [route × 3 + (良, 可, 不可)], in percent; each a single-precision value. */
  private readonly increments = new Float32Array(9)
  private readonly clearPoints: number

  /** A chart's gauge; `routeNotes` are the judgeable notes played on Normal, Expert and Master. */
  constructor(routeNotes: readonly number[], course: string, level: number) {
    const rules = rulesOf(course, level)
    this.clearPoints = rules.clearPoints
    const volume = [1, 0.5, -Math.abs(rules.damageRate)]
    // A route without notes takes the last finite route's increments ×3 (0.4 before any).
    let finite = f32(0.4)
    for (let route = 0; route < 3; route++) {
      const maxCombo = f32(f32(routeNotes[route]) * f32(rules.gaugeRate / 100))
      // A float widened to double, then divided as a double.
      const share = f32(10000 / maxCombo) / 100
      const infinite = share === Infinity || share === -Infinity
      if (!infinite) finite = f32(share)
      for (let j = 0; j < 3; j++) {
        const value = infinite ? f32(f32(finite * volume[j]) * 3) : f32(finite * volume[j])
        // Truncated to four decimals.
        this.increments[route * 3 + j] = f32(Math.trunc(f32(value * 10000)) / 10000)
      }
    }
  }

  /** The gauge on the 10000-point scale. */
  points(): number {
    return roundDigits(this.filled * 100, 3)
  }

  /** From 0 to 1. */
  value(): number {
    return this.filled / 100
  }

  /** In whole percent. */
  percent(): number {
    return Math.floor(this.filled + POINTS_EPSILON)
  }

  clearThreshold(): number {
    return this.clearPoints / MAXIMUM_POINTS
  }

  isClear(): boolean {
    return this.points() >= this.clearPoints
  }

  isFull(): boolean {
    return this.points() >= MAXIMUM_POINTS
  }

  private add(change: number): void {
    const filled = roundDigits(this.filled + change, 5)
    // As .NET's Math.Max(0.0, …): an emptied gauge is +0, never −0.
    this.filled = filled <= 0 ? 0 : Math.min(filled, 100)
  }

  applyMine(): void {
    this.add(-MINE_DAMAGE)
  }

  /** What a judgment moves the gauge by on a route, in percent: 0 良, 1 可, 2 不可. */
  increment(result: number, route: BranchRoute): number {
    return this.increments[route * 3 + result]
  }

  /** Moves the gauge by a judgment's increment on a route. */
  apply(result: number, route: BranchRoute): void {
    this.add(this.increment(result, route))
  }
}
