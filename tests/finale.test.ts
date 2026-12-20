import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipFrame, clipSeconds, sample, type Clip } from '../src/engine/clip'
import { ENDING_SECONDS, crownOf, scoreRank } from '../src/engine/finale'

const clip = (name: string) => JSON.parse(readFileSync(resolve(__dirname, '../skin/Clips', `${name}.json`), 'utf8')) as Clip

describe('the score rank', () => {
  it('is a share of the kiwami line, as ScoreRankUtil has it', () => {
    const kiwami = 1_000_000
    expect([0, 499_999, 500_000, 599_999, 600_000, 700_000, 800_000, 900_000, 949_999, 950_000, 999_999, 1_000_000].map((score) => scoreRank(score, kiwami))).toEqual([
      0, 0, 1, 1, 2, 3, 4, 5, 5, 6, 6, 7,
    ])
    // Without rounding: 50 % of an odd line is not reached by its half rounded down.
    expect(scoreRank(500_000, 1_000_001)).toBe(0)
  })
})

describe('the ending', () => {
  it('is that of the crown, as PlayResult.ResultCrown has it', () => {
    const play = { clear: true, bad: 0, mines: 0, ok: 0 }
    expect(crownOf(play)).toBe('donderful')
    expect(crownOf({ ...play, ok: 3 })).toBe('fullCombo')
    expect(crownOf({ ...play, ok: 3, mines: 1 })).toBe('clear')
    expect(crownOf({ ...play, bad: 1 })).toBe('clear')
    expect(crownOf({ ...play, clear: false })).toBe('fail')
  })

  it('lasts as long as its clip', () => {
    const names = { fail: 'EndingFail', clear: 'EndingClear', fullCombo: 'EndingFullCombo', donderful: 'EndingDonderful' } as const
    for (const [crown, name] of Object.entries(names)) expect(ENDING_SECONDS[crown as keyof typeof names]).toBeCloseTo(clipSeconds(clip(name)), 9)
  })
})

describe('a clip', () => {
  it('steps from key to key and stands on its last frame', () => {
    const rank = clip('PlayScoreRank')
    const alpha = rank.layers[0].a
    expect(sample(alpha, clipFrame(rank, 0), 1)).toBe(0)
    expect(sample(alpha, clipFrame(rank, 14 / 60), 1)).toBe(1)
    expect(sample(alpha, clipFrame(rank, 100), 1)).toBe(0)
    expect(sample(undefined, 3, 7)).toBe(7)
  })
})
