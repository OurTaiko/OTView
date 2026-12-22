import { expect, it } from 'vitest'
import { judgmentScale } from '../src/engine/judgment'

it('holds the JudgmentFade keys between samples, including the peak at frame 3 of 60 fps', () => {
  for (const [seconds, height] of [
    [0, 82], [0.0009, 82], [0.001, 82.2], [1 / 60, 85.2], [3 / 60, 92],
    [0.05001, 90], [0.06657, 88], [0.14942, 78], [0.16599, 76], [1 / 6, 80],
  ]) expect(80 * judgmentScale(seconds)).toBeCloseTo(height)
})
