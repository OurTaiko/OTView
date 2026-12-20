// The files of the skin the player reads: the ones kept in this repository's `skin` folder
// (tools/sync-skin.mjs copies them from the game's skin by this list) and sent with the package.
// Nothing is imported here, so that tool can read it.

const range = (count: number, name: (i: number) => string) => Array.from({ length: count }, (_, i) => name(i))

/** The pictures the lane draws, relative to the skin's `Graphics/game`. */
export const pictures = [
  'notes/notes_atlas.png',
  'notes/moji.png',
  'lane/lane_background.png',
  'lane/lane_hit_circle.png',
  'lane/1p_lane_cover.png',
  'lane/lane_score_cover.png',
  'lane/score_number.png',
  'lane/lane_difficulty.png',
  'lane/drum.png',
  'lane/drum_don.png',
  'lane/drum_kat.png',
  'hit_effect/firework.png',
  'hit_effect/outer_effect_good.png',
  'hit_effect/outer_effect_ok.png',
  'hit_effect/judge_good.png',
  'hit_effect/judge_ok.png',
  'hit_effect/judge_bad.png',
  'hit_effect/hit_effect_good.png',
  'hit_effect/hit_effect_good_big.png',
  'hit_effect/hit_effect_ok.png',
  'hit_effect/hit_effect_ok_big.png',
  'hit_effect/outer_good.png',
  'hit_effect/outer_good_big.png',
  'hit_effect/outer_ok.png',
  'hit_effect/outer_ok_big.png',
  'combo/counter.png',
  'combo/counter_100.png',
  'combo/counter_gold.png',
  'combo/combo_ja.png',
  'combo/combo_100_ja.png',
  'combo/gleam.png',
  'combo/announce_bg_1p.png',
  'combo/announce_digit_1p.png',
  'combo/announce_text.png',
  'drumroll_counter/bubble.png',
  'drumroll_counter/counter.png',
  'balloon/bubble.png',
  'balloon/pop.png',
  'branch/normal.png',
  'branch/expert.png',
  'branch/master.png',
  'branch/expert_bg.png',
  'branch/master_bg.png',
  'branch/level_up.png',
  'branch/level_down.png',
  'gauge/1p_unfilled.png',
  'gauge/1p_bar.png',
  'gauge/1p_bar_fade.png',
  'gauge/bar_clear_top.png',
  'gauge/bar_clear_bottom.png',
  'gauge/bar_clear_fade.png',
  'gauge/bar_clear_transition.png',
  'gauge/bar_clear_transition_fade.png',
  'gauge/clear_ja.png',
  'gauge/clear_dark_ja.png',
  'gauge/hit_effect.png',
  'gauge/rainbow_easy.png',
  'gauge/rainbow_normal.png',
  'gauge/rainbow_hard.png',
  'gauge/tamashii.png',
  'gauge/tamashii_dark.png',
  'gauge/tamashii_overlay.png',
  'gauge/tick.png',
  ...range(8, (i) => `gauge/tamashii_fire/${i}.png`),
  'gogo_time/fire.png',
  'gogo_time/lane_effect.png',
  ...range(30, (i) => `gogo_time/explosion/explosion_${i}.png`),
  'kusudama/renda.png',
  'kusudama/counter.png',
]

/** The kusudama's ball, whole and opening: large, so only fetched for a chart with one. */
export const ball = range(5, (i) => `kusudama/kusudama/${i}.png`)

/** The sheets cut into named sprites. */
export const sheets = new Set(['notes/notes_atlas.png', 'notes/moji.png', 'lane/lane_difficulty.png'])

/** The sounds, under the skin's `Sounds`. */
export const sounds = {
  don: 'don.ogg',
  ka: 'ka.ogg',
  balloon: 'balloon_pop.ogg',
  kusudama: 'kusudama_pop.ogg',
} as const

/** The voice that calls a combo out: 50, then each hundred up to 1000. */
export function comboVoice(combo: number): string | null {
  if (combo === 50) return 'combo/50_1p.ogg'
  if (combo >= 100 && combo % 100 === 0) return `combo/${Math.min(combo, 1000)}_1p.ogg`
  return null
}

/** Every file of the skin the player reads, as paths under the skin's folder. */
export function skinFiles(): string[] {
  const voices = [50, ...Array.from({ length: 10 }, (_, i) => (i + 1) * 100)].map((combo) => comboVoice(combo) as string)
  return [
    ...[...pictures, ...ball].map((name) => `Graphics/game/${name}`),
    ...[...sheets].map((name) => `Graphics/game/${name}.meta`),
    ...[...Object.values(sounds), ...voices].map((name) => `Sounds/${name}`),
  ]
}
