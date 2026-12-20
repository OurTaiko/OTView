// The game's clips (its Generated/Clips/*.anim), as tools/sync-skin.mjs bakes them into the skin's
// `Clips/<name>.json`: each layer's curves as [frame, value] keys at 60 frames a second. The game's
// clips step from key to key (every tangent is constant), so a frame's value is the last key's
// at or before it, which is what Unity's sampling gives too.

/** A curve: [frame, value] keys in order. */
export type Keys<T> = [number, T][]

/** One of the clip's layers (a child of the clip's root), named as in the game. */
export type ClipLayer = {
  path: string
  /** Anchored position (y up, as Unity has it), size, pivot (0–1, from the bottom left). */
  x?: Keys<number>
  y?: Keys<number>
  w?: Keys<number>
  h?: Keys<number>
  px?: Keys<number>
  py?: Keys<number>
  /** Scale, and rotation in degrees (anticlockwise, as Unity has it). */
  sx?: Keys<number>
  sy?: Keys<number>
  r?: Keys<number>
  /** Alpha (an Image's color, or a CanvasGroup's), and whether it is drawn at all (0 or 1). */
  a?: Keys<number>
  on?: Keys<number>
  /** The picture, as a path under the skin's Graphics/game; null for none. */
  sprite?: Keys<string | null>
  /** 1 while it is added onto what is under it (the game's UI Additive material). */
  add?: Keys<number>
}

export type Clip = {
  name: string
  /** How many frames it has; it stands on the last one after. */
  frames: number
  layers: ClipLayer[]
}

export const CLIP_FPS = 60

/** The clip's length in seconds. */
export function clipSeconds(clip: Clip): number {
  return (clip.frames - 1) / CLIP_FPS
}

/** The frame shown `seconds` into a clip: the last one once it is over. */
export function clipFrame(clip: Clip, seconds: number): number {
  return Math.min(Math.max(Math.floor(seconds * CLIP_FPS + 1e-6), 0), clip.frames - 1)
}

/** A curve's value at a frame; `fallback` without the curve. */
export function sample<T>(keys: Keys<T> | undefined, frame: number, fallback: T): T {
  if (!keys || keys.length === 0) return fallback
  let [low, high] = [0, keys.length - 1]
  if (frame < keys[0][0]) return keys[0][1]
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (keys[middle][0] <= frame) low = middle
    else high = middle - 1
  }
  return keys[low][1]
}

/** Every picture a clip shows, as paths under the skin's Graphics/game. */
export function clipPictures(clip: Clip): string[] {
  const found = new Set<string>()
  for (const layer of clip.layers) for (const [, sprite] of layer.sprite ?? []) if (sprite) found.add(sprite)
  return [...found].sort()
}
