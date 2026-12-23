// What is written over the lane, in fonts the page has and the player does not.

import type { Text } from 'pixi.js'

export const FALLBACK = '"Hiragino Sans", "Noto Sans CJK JP", "Microsoft YaHei", sans-serif'

/**
 * The fonts of what is written over the lane, which the page has and the player does not: each a
 * CSS font-family value ('"My Title Font"', or a list), of fonts the page declared (@font-face,
 * FontFace) or the visitor's system has. What is left out is written in a plain sans-serif.
 */
export type Fonts = {
  /** The song's name and what is under it. */
  title?: string
  /** A replay's timing beside the judgement. */
  numbers?: string
  /** The lyrics (setLyrics), at weight 500. */
  lyrics?: string
}

/** Texts of one size in the plain font, and in the page's from when it is there. */
export class Lettering {
  private family: string | null = null

  constructor(
    private readonly texts: readonly Text[],
    private readonly size: number,
    /** What is written in it, for the browser to know which files of the font are wanted. */
    private readonly sample: () => string,
    /** They are written again and may have other widths. */
    private readonly rewritten: () => void = () => undefined,
  ) {}

  /** Writes in another font: in the plain one without it, and until it is there. */
  set(family: string | undefined): void {
    for (const text of this.texts) text.style.fontFamily = FALLBACK
    this.rewritten()
    this.family = family || null
    // A font the page only declared is not fetched until something is written in it.
    void this.loaded()
    this.look()
  }

  /**
   * Whether the font awaited has come; what is in it is then written and measured again. (Until
   * then the style does not name it, as text is measured once per style.)
   */
  look(): void {
    const { family } = this
    if (family === null) return
    try {
      if (!document.fonts.check(`${this.size}px ${family}`, this.sample())) return
      for (const text of this.texts) text.style.fontFamily = `${family}, ${FALLBACK}`
      this.rewritten()
    } catch {
      // not a font-family value: left in the plain font
    }
    this.family = null
  }

  /** Resolves once the font is there, or could not be had. */
  async loaded(): Promise<void> {
    if (this.family === null) return
    try {
      await document.fonts.load(`${this.size}px ${this.family}`, this.sample())
    } catch {
      // It stays in the plain font.
    }
  }
}
