// Reading `.otanim` files (the format is the otanim repository's SPEC.md): one picture, parts of
// it with fixed corners on it, and clips whose frames place every part they draw. It reads what
// the stage's files need and no more, into flat arrays because a band's clip has hundreds of
// thousands of drawings.

export type Part = {
  /** 0 normal, 1 light added to what is behind it, 2 multiply, 3 screen. */
  blend: number
  /** The four corners' places on the picture, 0–1 from its top left: u, v of each. */
  uv: Float32Array
}

export type Clip = {
  name: string
  fps: number
  loops: boolean
  /** The frame a loop goes back to; the frames before it play once. */
  loopFrom: number
  /** Where each frame's drawings start in the arrays below, and the end. */
  frames: Uint32Array
  /** Each drawing's part, back to front within a frame. */
  part: Uint16Array
  /** How opaque each drawing is, 0–255. */
  alpha: Uint8Array
  /** Each drawing's corners in the file's steps, y up: x, y of each of the four. */
  at: Int16Array
}

export type Otanim = {
  /** Whether the picture's colours are already multiplied by how opaque they are. */
  premultiplied: boolean
  /** The box the clips are drawn in, y up: left, bottom, right, top. */
  view: [number, number, number, number]
  /** The length of one step of a corner's place. */
  unit: number
  /** The picture, a PNG. */
  picture: Uint8Array<ArrayBuffer>
  parts: Part[]
  clips: Clip[]
}

/** A frame, the one after it, and how far towards that one a time is. */
export type Playhead = { frame: number; next: number; towards: number }

/** The bytes one drawing takes in a clip: its part, a flag, its colour and four corners. */
const DRAWING = 2 + 1 + 4 + 16

class Reader {
  private at = 0
  private readonly view: DataView

  constructor(readonly bytes: Uint8Array<ArrayBuffer>) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get done(): boolean {
    return this.at >= this.bytes.length
  }

  /** Steps over `count` bytes and says where they start. */
  skip(count: number): number {
    const start = this.at
    if (start + count > this.bytes.length) throw new Error('the file ends early')
    this.at = start + count
    return start
  }

  take(count: number): Uint8Array<ArrayBuffer> {
    const start = this.skip(count)
    return this.bytes.subarray(start, start + count)
  }

  u8(): number {
    return this.bytes[this.skip(1)]
  }

  u16(): number {
    return this.view.getUint16(this.skip(2), true)
  }

  u32(): number {
    return this.view.getUint32(this.skip(4), true)
  }

  f32(): number {
    return this.view.getFloat32(this.skip(4), true)
  }

  string(): string {
    return new TextDecoder().decode(this.take(this.u16()))
  }
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const tagOf = (bytes: Uint8Array): string => String.fromCharCode(...bytes)

export async function readOtanim(bytes: Uint8Array<ArrayBuffer>): Promise<Otanim> {
  const file = new Reader(bytes)
  if (tagOf(file.take(4)) !== 'OTAN' || file.u16() !== 1) throw new Error('not an otanim of version 1')
  const premultiplied = (file.u16() & 1) !== 0
  let view: Otanim['view'] = [0, 0, 1, 1]
  let unit = 1
  let picture: Uint8Array<ArrayBuffer> | null = null
  const parts: Part[] = []
  const clips: Clip[] = []
  while (!file.done) {
    const tag = tagOf(file.take(4))
    const chunk = file.take(file.u32())
    if (tag === 'INFO') {
      const info = new Reader(chunk)
      view = [info.f32(), info.f32(), info.f32(), info.f32()]
      unit = info.f32()
    } else if (tag === 'TEXR') {
      picture = chunk
    } else if (tag === 'PART') {
      const data = new Reader(await inflate(chunk))
      while (!data.done) {
        const name = data.string()
        const blend = data.u8()
        const corners = data.u16()
        const indices = data.u16()
        if (corners !== 4) throw new Error(`${name} has ${corners} corners; only rectangles are drawn`)
        const uv = new Float32Array(8)
        for (let i = 0; i < 8; i++) uv[i] = data.u16() / 65535
        // The corners go around, in every file two triangles from the first; the list is not kept.
        data.skip(2 * indices)
        parts.push({ blend, uv })
      }
    } else if (tag === 'CLIP') {
      clips.push(readClip(await inflate(chunk), parts.length))
    }
    // A chunk not known is one of a later version: stepped over.
  }
  if (!picture) throw new Error('no picture')
  return { premultiplied, view, unit, picture, parts, clips }
}

function readClip(inflated: Uint8Array<ArrayBuffer>, parts: number): Clip {
  const data = new Reader(inflated)
  const name = data.string()
  const fps = data.f32()
  const loops = (data.u8() & 1) !== 0
  const count = data.u32()
  const loopFrom = data.u32()
  if (count === 0 || loopFrom >= count) throw new Error(`the clip ${name} has ${count} frames and loops from ${loopFrom}`)
  // No more drawings than the bytes left have room for, nor frames than they can count.
  const room = Math.floor(inflated.length / DRAWING)
  if (count > inflated.length) throw new Error('the file ends early')
  const frames = new Uint32Array(count + 1)
  const part = new Uint16Array(room)
  const alpha = new Uint8Array(room)
  const at = new Int16Array(8 * room)
  const bytes = inflated
  let drawn = 0
  let before = 0
  for (let frame = 0; frame < count; frame++) {
    const start = drawn
    for (let left = data.u16(); left > 0; left--) {
      const from = data.skip(DRAWING)
      const index = bytes[from] | (bytes[from + 1] << 8)
      if (index >= parts) throw new Error(`the clip ${name} draws a part that is not there`)
      const difference = (bytes[from + 2] & 1) !== 0
      // (None of these files colours a part; only how opaque it is is kept.)
      part[drawn] = index
      alpha[drawn] = bytes[from + 6]
      // The same part in the frame before, nearly always in the same place of its list.
      let last = -1
      if (difference) {
        last = before + (drawn - start)
        if (last >= start || part[last] !== index) {
          last = before
          while (last < start && part[last] !== index) last += 1
          if (last >= start) throw new Error(`the clip ${name}: a difference from a part not drawn before`)
        }
      }
      for (let i = 0; i < 8; i++) {
        const value = bytes[from + 7 + 2 * i] | (bytes[from + 8 + 2 * i] << 8)
        // The array wraps a sum past 16 bits around, as the format says.
        at[8 * drawn + i] = last < 0 ? value : value + at[8 * last + i]
      }
      drawn += 1
    }
    before = start
    frames[frame + 1] = drawn
  }
  return { name, fps, loops, loopFrom, frames, part: part.subarray(0, drawn), alpha: alpha.subarray(0, drawn), at: at.subarray(0, 8 * drawn) }
}

/** How many frames a clip has. */
export function framesOf(clip: Clip): number {
  return clip.frames.length - 1
}

/** The frame at `seconds`, the one after it, and how far towards that one it is, written to `out`. */
export function frameAt(clip: Clip, seconds: number, out: Playhead): Playhead {
  const count = framesOf(clip)
  let at = seconds * clip.fps
  if (!(at > 0)) at = 0
  if (!clip.loops) {
    out.frame = Math.min(Math.floor(at), count - 1)
    out.next = Math.min(out.frame + 1, count - 1)
    out.towards = out.frame + 1 < count ? at - Math.floor(at) : 0
    return out
  }
  if (at >= count) at = clip.loopFrom + ((at - clip.loopFrom) % (count - clip.loopFrom))
  out.frame = Math.min(Math.floor(at), count - 1)
  out.next = out.frame + 1 < count ? out.frame + 1 : clip.loopFrom
  out.towards = at - Math.floor(at)
  return out
}
