// The fonts of the page here: the game's, read from its checkout like the stage (the dev server
// serves them under /assets/fonts/). A site that uses the package gives the player its own.
import type { Fonts } from '../engine/lettering'

const TITLE = 'OurTaiko Title'
const NUMBERS = 'OurTaiko Numbers'

/** Declares the game's fonts and names them for the player, which asks for them as it writes. */
export function gameFonts(assets: string): Fonts {
  const fonts: [string, string][] = [
    [TITLE, '大江户勘亭流.otf'],
    [NUMBERS, 'DomCasualLTPro-Bold.ttf'],
  ]
  for (const [family, file] of fonts) {
    document.fonts.add(new FontFace(family, `url("${assets}fonts/${encodeURIComponent(file)}")`))
  }
  return { title: `"${TITLE}"`, numbers: `"${NUMBERS}"` }
}
