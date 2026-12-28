// How many pixels the picture is made of. What a frame costs goes with them, so past what the eye
// gains by them they stop growing with the window: a large one is as fast as a middling one.

/** The hands' canvas at most, in pixels, but in a video: the 3D is the dearest part of a frame. */
export const HANDS_MOST = { width: 1920, height: 1080 } as const
/** The picture at most: the skin is drawn for 1920 by 1080, and text and the Don gain a little beyond it. */
export const PICTURE_MOST = { width: 2560, height: 1440 } as const

/** The screen's pixels to a CSS pixel, as far as they are drawn. */
export const densityOf = (ratio: number): number => Math.min(ratio || 1, 2)

/**
 * The canvas's size in pixels, shown in a box of `width` by `height` CSS pixels on a screen of `ratio`
 * pixels to one. `fills`: the hands fill the picture, which has no more in it than theirs.
 */
export function pixelsOf(width: number, height: number, ratio: number, fills: boolean): [width: number, height: number] {
  const most = fills ? HANDS_MOST : PICTURE_MOST
  const fine = Math.min(densityOf(ratio), most.width / Math.max(width, 1), most.height / Math.max(height, 1))
  return [Math.max(1, Math.round(width * fine)), Math.max(1, Math.round(height * fine))]
}
