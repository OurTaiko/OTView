// The song's name and what is under it, at the top right over 1P's lane: one for the play,
// however many play it.

import { Container, Text } from 'pixi.js'
import { FALLBACK, type Fonts, Lettering } from './lettering'

export class Titles {
  readonly view = new Container()
  private readonly title: Text
  private readonly subtitle: Text
  private readonly letters: Lettering

  constructor(info: { title: string; subtitle: string }, fonts: Fonts) {
    const outlined = (size: number) => ({
      fontFamily: FALLBACK,
      fontSize: size,
      fill: 0xffffff,
      stroke: { color: 0x000000, width: size / 7, join: 'round' as const },
    })
    this.title = new Text({ text: info.title, style: outlined(57) })
    this.subtitle = new Text({ text: info.subtitle, style: outlined(33) })
    this.view.addChild(this.title, this.subtitle)
    this.letters = new Lettering(
      [this.title, this.subtitle],
      57,
      () => this.title.text + this.subtitle.text,
      () => this.fit(),
    )
    this.setFonts(fonts)
  }

  setFonts(fonts: Fonts): void {
    this.letters.set(fonts.title)
  }

  /** Another chart's: only made again if they changed. */
  take({ title, subtitle }: { title: string; subtitle: string }): void {
    if (title === this.title.text && subtitle === this.subtitle.text) return
    this.title.text = title
    this.subtitle.text = subtitle
    this.fit()
  }

  /** Right edge at 1878, squeezed into 1113. */
  private fit(): void {
    for (const [text, middle] of [
      [this.title, 63],
      [this.subtitle, 126],
    ] as const) {
      text.scale.set(1)
      const squeeze = Math.min(1113 / Math.max(text.width, 1), 1)
      text.scale.set(squeeze)
      text.position.set(1878 - text.width, middle - text.height / 2)
    }
  }

  draw(): void {
    this.letters.look()
  }

  fontsLoaded(): Promise<void> {
    return this.letters.loaded()
  }

  destroy(): void {
    this.view.destroy({ children: true })
  }
}
