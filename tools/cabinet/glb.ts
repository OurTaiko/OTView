// Reading and writing .glb files as they are: their JSON and their one buffer.

export type Gltf = Record<string, any>

export function readGlb(file: Uint8Array): { json: Gltf; bin: Uint8Array } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('This is not a .glb file.')
  const length = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + length)))
  return { json, bin: file.subarray(28 + length, 28 + length + view.getUint32(20 + length, true)) }
}

export function writeGlb(json: Gltf, bin: Uint8Array): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify(json))
  const [head, body] = [Math.ceil(text.length / 4) * 4, Math.ceil(bin.length / 4) * 4]
  const file = new Uint8Array(28 + head + body)
  const view = new DataView(file.buffer)
  const words = [0x46546c67, 2, file.length, head, 0x4e4f534a]
  words.forEach((word, i) => view.setUint32(i * 4, word, true))
  file.fill(0x20, 20 + text.length, 20 + head)
  file.set(text, 20)
  view.setUint32(20 + head, body, true)
  view.setUint32(24 + head, 0x004e4942, true)
  file.set(bin, 28 + head)
  return file
}

/** The file without its pictures, for where there is nothing to read them with (node). */
export function withoutPictures(file: Uint8Array): Uint8Array<ArrayBuffer> {
  const { json, bin } = readGlb(file)
  for (const key of ['images', 'textures', 'samplers']) delete json[key]
  json.materials = json.materials?.map(({ name }: { name: string }) => ({ name }))
  for (const key of ['extensionsUsed', 'extensionsRequired']) json[key] = json[key]?.filter((name: string) => name !== 'EXT_texture_webp')
  return writeGlb(json, bin)
}

const KINDS = new Map<unknown, number>([[Uint8Array, 5121], [Uint16Array, 5123], [Float32Array, 5126]])

/** Puts data into the one buffer of a file that is being made. */
export class Packer {
  private readonly chunks: Uint8Array[] = []
  private length = 0

  constructor(readonly json: Gltf) {
    Object.assign(json, { accessors: [], bufferViews: [], buffers: [] })
  }

  view(data: ArrayBufferView, target?: number): number {
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: data.byteLength, ...(target && { target }) })
    const padding = (4 - (data.byteLength % 4)) % 4
    this.chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), new Uint8Array(padding))
    this.length += data.byteLength + padding
    return this.json.bufferViews.length - 1
  }

  /** `size`: how many numbers one of them is. */
  accessor(data: Float32Array | Uint16Array | Uint8Array, size: number, target?: number, more: Gltf = {}): number {
    const type = size === 1 ? 'SCALAR' : size === 16 ? 'MAT4' : `VEC${size}`
    return this.json.accessors.push({ bufferView: this.view(data, target), componentType: KINDS.get(data.constructor), count: data.length / size, type, ...more }) - 1
  }

  /** The corners of a mesh. */
  corners(data: Float32Array | Uint8Array, size: number, more?: Gltf): number {
    return this.accessor(data, size, 34962, more)
  }

  positions(data: Float32Array): number {
    const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
    for (let i = 0; i < data.length; i++) {
      min[i % 3] = Math.min(min[i % 3], data[i])
      max[i % 3] = Math.max(max[i % 3], data[i])
    }
    return this.corners(data, 3, { min, max })
  }

  triangles(index: ArrayLike<number>): number {
    return this.accessor(Uint16Array.from(index), 1, 34963)
  }

  finish(): Uint8Array<ArrayBuffer> {
    this.json.buffers = [{ byteLength: this.length }]
    const bin = new Uint8Array(this.length)
    let at = 0
    for (const chunk of this.chunks) {
      bin.set(chunk, at)
      at += chunk.length
    }
    return writeGlb(this.json, bin)
  }
}
