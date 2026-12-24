// A PNG of a picture and its mask. (A canvas forgets the colour of what is wholly seen through, and
// it shows at the edges of what is not.)

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})

export async function pngOf(picture: HTMLCanvasElement, mask: HTMLCanvasElement): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height } = picture
  const [colour, through] = [picture, mask].map((canvas) => (canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, width, height).data)
  for (let i = 3; i < colour.length; i += 4) colour[i] = through[i - 1]
  // Each row as what it is more than the row above it.
  const rows = new Uint8Array((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    const [row, from] = [y * (width * 4 + 1), y * width * 4]
    rows[row] = 2
    for (let x = 0; x < width * 4; x++) rows[row + 1 + x] = colour[from + x] - (y ? colour[from + x - width * 4] : 0)
  }
  const packed = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer())
  const head = new Uint8Array(13)
  new DataView(head.buffer).setUint32(0, width)
  new DataView(head.buffer).setUint32(4, height)
  head.set([8, 6], 8)
  return new Uint8Array(await new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', packed), chunk('IEND', new Uint8Array())]).arrayBuffer())
}

function chunk(name: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(data.length + 12)
  const view = new DataView(all.buffer)
  view.setUint32(0, data.length)
  all.set(new TextEncoder().encode(name), 4)
  all.set(data, 8)
  let crc = 0xffffffff
  for (const byte of all.subarray(4, data.length + 8)) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8)
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0)
  return all
}
