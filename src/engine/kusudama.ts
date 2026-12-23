// The kusudama's ball (KusudamaView): one over the whole picture, whoever's hits it takes.

import type { Ball } from './core'
import { ball as motion, stretch } from './effects'
import { Painter, number } from './painter'
import type { Skin } from './skin'
import { ball as pictures } from './skin-files'

export class KusudamaFigure {
  private readonly out = new Painter()
  readonly view = this.out.view
  private ball: Ball | null = null
  /** When its first hit, its last and the one that broke it were shown (chart time). */
  private first = 0
  private last = 0
  private broken: number | null = null

  constructor(private readonly skin: Skin) {}

  /** Fetches its pictures: the chart has one. */
  want(): void {
    this.skin.want(pictures)
  }

  /** The play stands somewhere: the ball as its hits left it. */
  reset(ball: Ball | null): void {
    this.ball = ball
    this.first = ball?.firstAt ?? 0
    this.last = ball?.lastAt ?? 0
    this.broken = ball?.brokenAt ?? null
  }

  /** The play goes on: what was hit since the frame before moves from now. */
  follow(ball: Ball | null, time: number): void {
    const before = this.ball
    this.ball = ball
    if (!ball) return
    const another = ball.firstAt !== before?.firstAt
    if (another) this.first = time
    if (another || ball.hits !== before?.hits) this.last = time
    if (ball.brokenAt === null) this.broken = null
    else if (another || before?.brokenAt == null) this.broken = time
  }

  /** From its first hit until it has opened and faded, or until its time is over. */
  draw(time: number): void {
    const { out, ball } = this
    out.begin()
    if (ball) this.list(ball, time)
    out.end()
  }

  private list(ball: Ball, time: number): void {
    const [shown, hit] = [time - this.first, time - this.last]
    const broken = this.broken === null ? null : time - this.broken
    if (shown < 0 || (broken === null ? !ball.rolling : broken >= motion.GONE)) return
    const { out } = this
    const picture = this.skin.find(`kusudama/kusudama/${motion.open(broken)}.png`)
    if (picture) {
      const size = motion.size(hit)
      const [w, h] = [2040 * size, 1872 * size]
      out.put(picture.texture, 960 - w / 2, -1527 + 936 - h / 2 + motion.drop(shown), w, h, motion.alpha(broken))
    }
    out.at(this.skin.get('kusudama/renda.png').texture, 780, 420 + motion.caption(shown), motion.captionAlpha(shown, broken))
    if (shown >= motion.DROP && broken === null && ball.remaining > 0) {
      const grown = stretch(hit)
      number(out, this.skin.get('kusudama/counter.png'), ball.remaining, (i, n) => 960 - n * 120 + i * 240, 219 - grown, 240, 312 + grown)
    }
  }

  destroy(): void {
    this.view.destroy({ children: true })
  }
}
