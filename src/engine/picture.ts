// A chart's background picture (BGIMAGE): over the whole of the play's picture with its proportions
// kept, all of it one way and its middle the other (the game's ChartBackdropView). As in the game
// it is a PNG, a JPEG or a WebP.

import { Container, ImageSource, Rectangle, Sprite, Texture } from 'pixi.js'
import { DESIGN_H, DESIGN_W } from './layout'

/** The widest or tallest picture read, the longest side it is kept at, and the most bytes of its file: the game's. */
const SIDE_READ = 8192
const SIDE_KEPT = 2560
const BYTES = 32 * 1024 * 1024

/** The part of a picture of a size that covers an area of the proportions of the play's picture. */
export function cover(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(DESIGN_W / width, DESIGN_H / height)
  const seen = { width: Math.min(DESIGN_W / scale, width), height: Math.min(DESIGN_H / scale, height) }
  return { x: (width - seen.width) / 2, y: (height - seen.height) / 2, ...seen }
}

/** Whether a file's first bytes are those of a picture the game shows. */
export function isPicture(head: Uint8Array): boolean {
  const text = String.fromCharCode(...head.subarray(0, 12))
  return text.startsWith('\x89PNG\r\n\x1a\n') || text.startsWith('\xff\xd8\xff') || (text.startsWith('RIFF') && text.endsWith('WEBP'))
}

export class PictureFigure {
  readonly view = new Container()

  private constructor(private readonly bitmap: ImageBitmap) {
    const source = new ImageSource({ resource: bitmap, alphaMode: 'premultiply-alpha-on-upload' })
    const { x, y, width, height } = cover(bitmap.width, bitmap.height)
    const sprite = new Sprite(new Texture({ source, frame: new Rectangle(x, y, width, height) }))
    sprite.setSize(DESIGN_W, DESIGN_H)
    this.view.addChild(sprite)
  }

  /** Reads a picture's file. Rejects with 'PICTURE_UNREADABLE' if it is none the game shows. */
  static async open(file: Blob): Promise<PictureFigure> {
    const unreadable = () => new Error('PICTURE_UNREADABLE')
    if (file.size > BYTES || !isPicture(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) throw unreadable()
    const whole = await createImageBitmap(file).catch(() => Promise.reject(unreadable()))
    const side = Math.max(whole.width, whole.height)
    if (side <= SIDE_KEPT) return new PictureFigure(whole)
    try {
      if (side > SIDE_READ) throw unreadable()
      const by = SIDE_KEPT / side
      const size = { resizeWidth: Math.max(Math.round(whole.width * by), 1), resizeHeight: Math.max(Math.round(whole.height * by), 1) }
      return new PictureFigure(await createImageBitmap(whole, { ...size, resizeQuality: 'high' }))
    } finally {
      whole.close()
    }
  }

  destroy(): void {
    this.view.destroy({ children: true, texture: true, textureSource: true })
    this.bitmap.close()
  }
}
