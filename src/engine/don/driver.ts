// Which motion the play calls for, the Don's tint and where it stands: the game's DonLaneDriver
// (OurTaikoPlay Runtime/Chara/DonLaneDriver.cs, after YataiDON's Player and its chara), for one
// 1P lane. It decides; a DonBody shows it.
//
// What is not as the game has it:
// - The game finds a long note by its index; a judged note comes here without one, so a balloon
//   or a kusudama is known by its end time.
// - "Hits stopped for 400 ms" is measured on the chart's clock (the game: the real one), so a
//   paused play does not leave the Don waiting with its balloon.
// - The lane's own count of 不可 in a row (PlayerLane.MissStreak) and the balloon counter's time
//   on screen (BalloonCounterView), which the game's driver asks the lane for, are kept here.
// - A seek (reset) stands the Don at rest for the state it lands in instead of at the song's start.

import type { DonJudged, DonState } from './types'

/** The motions the play calls for, by the game's names (Chara3D.Anim). A Don may not have them all. */
export type DonMotion =
  | 'Normal'
  | 'NormLoop'
  | 'NormUp'
  | 'NormDown'
  | 'Sabi'
  | 'SabiStart'
  | 'FullGage'
  | 'Miss'
  | 'Miss6'
  | 'Combo'
  | 'FullCombo'
  | 'BalloonNoBeat'
  | 'BalloonLoop'
  | 'BalloonSuccess'
  | 'BalloonFailure'
  | 'Kusu1PNoBeat'
  | 'Kusu1PIn'
  | 'Kusu1PLoop'
  | 'Kusu1PFailure'

/** Chara3D.SetTint as the driver uses it: black 0.35 over a miss streak, gold added on a full gauge. */
export type DonTint = 'none' | 'missStreak' | 'fullGauge'

/** What draws the Don. */
export interface DonBody {
  /** Chara3D.SetAnim: a loop becomes what a one-shot goes back to when it ends. */
  setAnim(motion: DonMotion): void
  setTint(tint: DonTint): void
  /** On its spot under the lane, or holding the balloon over it. */
  stand(holdingBalloon: boolean): void
  /** Chara3D.IsBalloonResult: cheering or sulking about a balloon. */
  readonly isBalloonResult: boolean
}

/** PlayerLane.MissStreakDark: 不可 in a row that darken the Don. */
export const missStreakDark = 6
/** Without a hit for this long, the Don waits with its balloon. */
const balloonIdleSeconds = 0.4
/** BalloonCounterView.PopFadeSeconds: a popped balloon's counter fades out. */
const popFadeSeconds = 0.166

const Judgment = { Good: 0, Ok: 1, Bad: 2, Roll: 3 } as const
const Kind = { Roll: 5, BigRoll: 6, Balloon: 7, Kusudama: 9 } as const
const isLong = (kind: number) => kind === Kind.Roll || kind === Kind.BigRoll || kind === Kind.Balloon || kind === Kind.Kusudama

export class DonDriver {
  private gogo = false
  private gaugeClear = false
  private gaugeFull = false
  private tintedMissStreak = false
  private tintedRainbow = false
  private missStreak = 0
  /** A balloon (by its end time): whether hits stopped for a while, whether its counter is up. */
  private balloon: number | null = null
  private finishedBalloon: number | null = null
  private balloonIdle = false
  private balloonCounting = false
  private balloonPopped = false
  private lastBalloonHit = 0
  /** A kusudama the Don is pumping (by its end time), until the ball breaks or ends. */
  private kusudama: number | null = null
  /** The balloon counter on screen: until an unpopped balloon's time is over, or a popped one has faded. */
  private counter: { end: number; lastHit: number; popped: boolean } | null = null

  constructor(private readonly body: DonBody) {}

  /** The loop the Don goes back to: GOGO's, the cleared gauge's, or the plain one. */
  private get restAnim(): DonMotion {
    return this.gogo ? 'Sabi' : this.gaugeClear ? 'NormLoop' : 'Normal'
  }

  /**
   * A motion the play calls for (GOGO TIME, the gauge, a miss, a combo). While the Don holds a
   * balloon or pumps a kusudama that motion is the roll's: the state behind the call is kept, and
   * the roll's end goes to the loop it then asks for (restAnim).
   */
  private react(motion: DonMotion): void {
    if (this.balloon === null && this.kusudama === null) this.body.setAnim(motion)
  }

  /** After a seek or a restart: no streak, no long note, at rest as this state has it. */
  reset(state: DonState): void {
    this.missStreak = 0
    this.balloon = this.finishedBalloon = this.kusudama = null
    this.balloonIdle = this.balloonCounting = this.balloonPopped = false
    this.counter = null
    this.gogo = state.gogo
    this.gaugeClear = state.clear
    this.gaugeFull = state.full
    this.tintedMissStreak = false
    this.tintedRainbow = state.full
    this.body.setTint(state.full ? 'fullGauge' : 'none')
    this.body.setAnim(this.restAnim)
    this.body.stand(false)
  }

  /**
   * A note was judged: a roll's hit goes to its balloon or kusudama, a 不可 plays a miss, and every
   * tenth combo a cheer.
   */
  judged(event: DonJudged, state: DonState): void {
    // Player::on_miss / on_note_correct: a drumroll or balloon hit neither adds to the streak nor ends it.
    if (event.judgment === Judgment.Bad) this.missStreak += 1
    else if (event.judgment !== Judgment.Roll) this.missStreak = 0

    if (event.judgment === Judgment.Roll) {
      if (event.kind === Kind.Balloon) {
        this.counter = { end: event.end, lastHit: state.time, popped: event.needed > 0 && event.hits >= event.needed }
        this.balloonHit(event, state.time)
      } else if (event.kind === Kind.Kusudama) this.kusudamaHit(event)
      return
    }
    if (event.judgment === Judgment.Bad) {
      // Player::on_miss
      if (!this.gogo && this.missStreak <= missStreakDark) this.react(this.missStreak === missStreakDark ? 'Miss6' : 'Miss')
      return
    }
    // Player::on_note_correct: every tenth combo outside GOGO TIME
    if (!isLong(event.kind) && state.combo > 0 && state.combo % 10 === 0 && !this.gogo) this.react('Combo')
  }

  /** A hit on a balloon: the Don takes it up and pumps, and cheers on the hit that pops it. */
  private balloonHit(event: DonJudged, time: number): void {
    if (event.end === this.finishedBalloon) return // hits judged after it popped
    if (this.balloon !== event.end) {
      this.balloon = event.end
      this.balloonIdle = true
      this.balloonCounting = false
    }
    this.balloonCounting = true
    this.balloonPopped = event.hits >= event.needed
    if (this.balloonIdle) {
      this.balloonIdle = false
      this.body.setAnim('BalloonLoop')
    }
    this.lastBalloonHit = time
    if (this.balloonPopped) {
      // Player::balloon_counter_manager: popped
      this.endBalloon()
      this.body.setAnim(this.restAnim)
      this.body.setAnim('BalloonSuccess')
    }
  }

  private endBalloon(): void {
    this.finishedBalloon = this.balloon
    this.balloon = null
    this.balloonIdle = false
    this.balloonCounting = false
  }

  /**
   * Player::on_kusudama_hit: the first hit raises the arms, each later one pumps. The hit that
   * breaks the ball ends it.
   */
  private kusudamaHit(event: DonJudged): void {
    if (this.kusudama !== event.end) {
      this.kusudama = event.end
      this.body.setAnim('Kusu1PNoBeat')
      this.body.setAnim('Kusu1PIn')
    } else this.body.setAnim('Kusu1PLoop')
    if (event.hits >= event.needed) this.endKusudama()
  }

  /**
   * Player::end_kusu_anim: broken, missed or over, the Don lowers its arms (YataiDON plays
   * KUSU1P_FAILURE however the ball ended).
   */
  private endKusudama(): void {
    this.kusudama = null
    this.body.setAnim(this.restAnim)
    this.body.setAnim('Kusu1PFailure')
  }

  /** Once a frame, on the chart clock: GOGO, the gauge, the balloon, the tint. (The tempo is the body's.) */
  update(state: DonState): void {
    if (state.gogo !== this.gogo) {
      this.gogo = state.gogo
      if (this.gogo) {
        this.react('Sabi')
        this.react('SabiStart')
      } else {
        // The loop first: a wince goes back to the loop it started from, and GOGO TIME's dance is over.
        this.react(this.restAnim)
        if (this.missStreak >= missStreakDark) this.react('Miss6')
        else if (this.missStreak > 0) this.react('Miss')
      }
    }

    if (state.full && !this.gaugeFull) this.react('FullGage')
    this.gaugeFull = state.full
    const streak = this.missStreak >= missStreakDark
    if (streak !== this.tintedMissStreak || state.full !== this.tintedRainbow) {
      if (this.tintedMissStreak && !streak) this.react(this.restAnim)
      this.tintedMissStreak = streak
      this.tintedRainbow = state.full
      this.body.setTint(streak ? 'missStreak' : state.full ? 'fullGauge' : 'none')
    }
    if (state.clear !== this.gaugeClear) {
      this.gaugeClear = state.clear
      if (!this.gogo) {
        this.react(this.restAnim)
        this.react(state.clear ? 'NormUp' : 'NormDown')
      }
    }
    this.updateBalloon(state.time)
    this.updateKusudama(state.time)
    // BalloonCounterView.ShowTime
    const counter = this.counter
    if (counter && ((!counter.popped && state.time > counter.end) || (counter.popped && state.time - counter.lastHit >= popFadeSeconds)))
      this.counter = null
    // Player::chara_at_balloon: the Don holds the balloon while it is hit, while its counter
    // shows (a popped one fades out first) and while it cheers or sulks about it.
    this.body.stand(this.balloonCounting || this.counter !== null || this.body.isBalloonResult)
  }

  /**
   * Ends a balloon whose time is over, sulking when it was not popped; while hits have stopped
   * the Don waits with it.
   */
  private updateBalloon(time: number): void {
    if (this.balloon === null) return
    if (time > this.balloon) {
      const popped = this.balloonPopped
      this.endBalloon()
      this.body.setAnim(this.restAnim)
      if (!popped) this.body.setAnim('BalloonFailure')
      return
    }
    if (!this.balloonIdle && time - this.lastBalloonHit > balloonIdleSeconds) {
      this.balloonIdle = true
      this.body.setAnim('BalloonNoBeat')
    }
  }

  /** Ends the kusudama once its time is over (a broken one ended at the hit that broke it). */
  private updateKusudama(time: number): void {
    if (this.kusudama !== null && time > this.kusudama) this.endKusudama()
  }

  /** Player::spawn_ending_anim: a cleared play without a 不可 cheers. */
  ending(cleared: boolean, fullCombo: boolean): void {
    if (this.balloon !== null) this.endBalloon()
    this.kusudama = null
    if (cleared && fullCombo) this.body.setAnim('FullCombo')
  }
}
