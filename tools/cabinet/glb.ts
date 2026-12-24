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
