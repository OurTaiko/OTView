// JudgmentFade.anim uses stepped Y keys, including a 10 μs hold at the peak.
// Unity samples clip time as a float, even when the playback clock is a double.
const fall = [0.05001, 0.06657, 0.08314, 0.09971, 0.116280004, 0.13285, 0.14942, 0.16599].map(Math.fround)

export function judgmentScale(seconds: number): number {
  const t = Math.fround(seconds)
  if (t < 0 || t >= Math.fround(0.16600999)) return 1
  if (t < fall[0]) {
    const ms = Math.round(t * 1000)
    const step = t < Math.fround(ms / 1000) ? ms - 1 : ms
    return 1.025 + step * 0.0025
  }
  for (let i = fall.length - 1; i >= 0; i--) {
    if (t >= fall[i]) return 1.125 - i * 0.025
  }
  return 1
}
