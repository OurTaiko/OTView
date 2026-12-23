// The files of the skin the player reads: the ones kept in this repository's `skin` folder
// (tools/sync-skin.mjs copies them from the game's skin by this list) and sent with the package.
// Nothing is imported here, so that tool can read it.

const range = (count: number, name: (i: number) => string) => Array.from({ length: count }, (_, i) => name(i))

/** The pictures the lane draws, relative to the skin's `Graphics/game`. */
export const pictures = [
  'notes/notes_atlas.png',
  'notes/moji.png',
  'notes/moji_drumroll_mid.png',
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
  'kusudama/renda.png',
  'kusudama/counter.png',
]

/** What 2P's lane has instead of 1P's: only fetched for a play of two. */
export const secondPictures = [
  'lane/2p_lane_cover.png',
  'combo/announce_bg_2p.png',
  'combo/announce_digit_2p.png',
  'gauge/2p_unfilled.png',
  'gauge/2p_bar.png',
  'gauge/2p_bar_fade.png',
]

/** The fireworks as GOGO starts, one picture a frame: more than half of what the lane draws, so only fetched for a chart with GOGO. */
export const fireworks = range(30, (i) => `gogo_time/explosion/explosion_${i}.png`)

/** The kusudama's ball, whole and opening: large, so only fetched for a chart with one. */
export const ball = range(5, (i) => `kusudama/kusudama/${i}.png`)

/** The sheets cut into named sprites. */
export const sheets = new Set(['notes/notes_atlas.png', 'notes/moji.png', 'lane/lane_difficulty.png'])

/**
 * The score rank's icons, 白粋 to 極 (the game's ScoreRank/1_White … 7_Kiwami): fetched once the
 * play's score reaches the first of them.
 */
export const rankIcons = [74, 76, 78, 80, 82, 84, 86].map((n) => `rank_result_anim/s${n}.png`)

/**
 * The game's clips the player plays (its Generated/Clips): sync-skin bakes each into the skin's
 * `Clips/<name>.json` and brings the pictures it shows, which are fetched only when it is played.
 * The endings, one for each crown (EndingView), and the score rank's badge (PlayScoreRankView).
 */
export const clips = ['EndingFail', 'EndingClear', 'EndingFullCombo', 'EndingDonderful', 'PlayScoreRank'] as const
export type ClipName = (typeof clips)[number]

/**
 * The ending's sounds, under the skin's `Sounds` (EndingView): one for each crown, and the voice
 * of a full combo or better.
 */
export const endingSounds = {
  fail: 'game/fail.ogg',
  clear: 'game/clear.ogg',
  fullCombo: 'game/full_combo.ogg',
  donderful: 'game/donderful_combo.ogg',
  fullComboVoice: 'game/full_combo_voice.ogg',
  donderfulVoice: 'game/donderful_combo_voice.ogg',
} as const

/** The sounds, under the skin's `Sounds`. */
export const sounds = {
  don: 'don.ogg',
  ka: 'ka.ogg',
  balloon: 'balloon_pop.ogg',
  kusudama: 'kusudama_pop.ogg',
} as const

/**
 * The most a combo is called out at: the game has a voice for 50 and for each hundred up to this
 * (its LaneHud's ComboAnnounceView.voices, 51 of them), and none beyond.
 */
const VOICES_UP_TO = 5000

/** The voice that calls a seat's combo out: 50, then each hundred up to 5000. */
export function comboVoice(combo: number, seat: 1 | 2 = 1): string | null {
  const called = combo === 50 || (combo >= 100 && combo <= VOICES_UP_TO && combo % 100 === 0)
  return called ? `combo/${combo}_${seat}p.ogg` : null
}

/**
 * Every file of the skin the player reads, as paths under the skin's folder; the pictures the
 * clips show are not listed here but in the baked clips (clip.ts `clipPictures`).
 */
export function skinFiles(): string[] {
  const voices = [50, ...Array.from({ length: VOICES_UP_TO / 100 }, (_, i) => (i + 1) * 100)].flatMap((combo) => [comboVoice(combo, 1) as string, comboVoice(combo, 2) as string])
  return [
    ...[...pictures, ...secondPictures, ...fireworks, ...ball, ...rankIcons].map((name) => `Graphics/game/${name}`),
    ...[...sheets].map((name) => `Graphics/game/${name}.meta`),
    ...[...Object.values(sounds), ...Object.values(endingSounds), ...voices].map((name) => `Sounds/${name}`),
    ...clips.map((name) => `Clips/${name}.json`),
  ]
}
