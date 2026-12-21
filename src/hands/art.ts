// What is printed on the cabinet, drawn here: old Japanese patterns (waves, fans, hexagons, a
// mountain) in the colours of the arcade cabinet, and the project's own marks where that one has
// its characters and its logo.

import { CanvasTexture, SRGBColorSpace, type Texture } from 'three'

type Context = CanvasRenderingContext2D

export function painted(width: number, height: number, paint: (c: Context) => void): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')
  if (!c) throw new Error('This browser has no 2D canvas.')
  paint(c)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

const RAINBOW = ['#f0533f', '#f7a23b', '#f6d64a', '#63bf8a', '#3fa7d6', '#8a67c0', '#ee7fa6']

/** Rows of overlapping scales, the sea of old prints. */
function waves(c: Context, x0: number, y0: number, x1: number, y1: number, r: number, colours: readonly string[], line: string): void {
  let row = 0
  for (let y = y0; y < y1 + r; y += r / 2, row++) {
    for (let x = x0 - r + (row % 2) * r, n = row * 3; x < x1 + r; x += 2 * r, n++) {
      for (const [part, scale] of [1, 0.7, 0.4].entries()) {
        c.beginPath()
        c.arc(x, y, r * scale, 0, Math.PI * 2)
        c.fillStyle = part === 1 ? line : colours[n % colours.length]
        c.fill()
      }
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.strokeStyle = line
      c.lineWidth = r * 0.09
      c.stroke()
    }
  }
}

function fan(c: Context, x: number, y: number, r: number, turn: number, colours: readonly [string, string]): void {
  c.save()
  c.translate(x, y)
  c.rotate(turn)
  const ribs = 9
  const open = 2.3
  for (let i = 0; i < ribs; i++) {
    const from = -Math.PI / 2 - open / 2 + (open / ribs) * i
    c.beginPath()
    c.arc(0, 0, r, from, from + open / ribs)
    c.arc(0, 0, r * 0.34, from + open / ribs, from, true)
    c.closePath()
    c.fillStyle = colours[i % 2]
    c.fill()
  }
  c.beginPath()
  c.arc(0, 0, r * 0.97, -Math.PI / 2 - open / 2, -Math.PI / 2 + open / 2)
  c.strokeStyle = '#f3c84b'
  c.lineWidth = r * 0.06
  c.stroke()
  c.beginPath()
  c.arc(0, 0, r * 0.1, 0, Math.PI * 2)
  c.fillStyle = '#b06a2c'
  c.fill()
  c.restore()
}

function hexagon(c: Context, x: number, y: number, r: number, fill: string, edge: string, width = r * 0.14): void {
  c.beginPath()
  for (let i = 0; i < 6; i++) c.lineTo(x + r * Math.cos((i * Math.PI) / 3), y + r * Math.sin((i * Math.PI) / 3))
  c.closePath()
  c.fillStyle = fill
  c.fill()
  c.strokeStyle = edge
  c.lineWidth = width
  c.lineJoin = 'round'
  c.stroke()
}

/** A project's mark (its square icon) in a disc with a white and a gold edge. */
function badge(c: Context, mark: CanvasImageSource, x: number, y: number, r: number): void {
  c.save()
  c.beginPath()
  c.arc(x, y, r * 1.14, 0, Math.PI * 2)
  c.fillStyle = '#e2a92f'
  c.fill()
  c.beginPath()
  c.arc(x, y, r * 1.08, 0, Math.PI * 2)
  c.fillStyle = '#fff'
  c.fill()
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.clip()
  c.drawImage(mark, x - r * 1.02, y - r * 1.02, r * 2.04, r * 2.04)
  c.restore()
}

function petals(c: Context, x: number, y: number, r: number, colour: string): void {
  c.fillStyle = colour
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5
    c.beginPath()
    c.arc(x + r * 0.55 * Math.cos(a), y + r * 0.55 * Math.sin(a), r * 0.42, 0, Math.PI * 2)
    c.fill()
  }
  c.beginPath()
  c.arc(x, y, r * 0.2, 0, Math.PI * 2)
  c.fillStyle = '#f6d64a'
  c.fill()
}

export type Marks = { play: CanvasImageSource; net: CanvasImageSource }

/** The board over the screen, 1.46 × 0.62 m. */
export function signArt({ play, net }: Marks): Texture {
  return painted(1752, 744, (c) => {
    waves(c, 0, 0, 1752, 744, 74, RAINBOW, 'rgb(255 255 255 / 0.55)')
    // Light from behind the middle.
    const glow = c.createRadialGradient(876, 500, 60, 876, 460, 700)
    glow.addColorStop(0, 'rgb(255 244 205 / 0.95)')
    glow.addColorStop(0.45, 'rgb(255 236 170 / 0.45)')
    glow.addColorStop(1, 'rgb(255 236 170 / 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, 1752, 744)
    // The mountain.
    c.beginPath()
    c.moveTo(560, 420)
    c.quadraticCurveTo(760, 260, 824, 84)
    c.lineTo(928, 84)
    c.quadraticCurveTo(992, 260, 1192, 420)
    c.closePath()
    c.fillStyle = '#3aa79c'
    c.fill()
    c.beginPath()
    c.moveTo(769, 206)
    c.quadraticCurveTo(806, 140, 824, 84)
    c.lineTo(928, 84)
    c.quadraticCurveTo(946, 140, 983, 206)
    for (const [i, x] of [950, 915, 876, 838, 802, 769].entries()) c.lineTo(x, i % 2 ? 176 : 226)
    c.closePath()
    c.fillStyle = '#fff'
    c.fill()
    fan(c, 236, 660, 300, -0.35, ['#fbe08a', '#f3a93c'])
    fan(c, 1516, 660, 300, 0.35, ['#bfe6ef', '#52a9c9'])
    for (const [x, y, r, colour] of [[120, 250, 54, '#f7a6c0'], [420, 170, 40, '#fff'], [1330, 160, 46, '#f7a6c0'], [1640, 270, 50, '#fff'], [660, 660, 36, '#f7a6c0'], [1096, 668, 36, '#fff']] as const) petals(c, x, y, r, colour)
    badge(c, play, 500, 372, 196)
    badge(c, net, 1252, 372, 196)
    // The name between them.
    c.save()
    c.translate(876, 536)
    c.font = '900 176px "Arial Black", "Helvetica Neue", "Hiragino Sans", sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    for (const [width, colour] of [[58, '#d79a21'], [44, '#fff'], [22, '#7b1410']] as const) {
      c.lineWidth = width
      c.strokeStyle = colour
      c.strokeText('OurTaiko', 0, 40, 860)
    }
    c.fillStyle = '#ef3b22'
    c.fillText('OurTaiko', 0, 40, 860)
    c.restore()
  })
}

/** A board beside the screen, 0.36 × 0.86 m; the right one is its mirror with other colours. */
export function sideArt(right: boolean): Texture {
  return painted(432, 1032, (c) => {
    if (right) {
      c.translate(432, 0)
      c.scale(-1, 1)
    }
    const colours = right ? ['#8a67c0', '#3fa7d6', '#bfe6ef', '#63bf8a'] : ['#f7a23b', '#ee7fa6', '#f6d64a', '#f0533f']
    waves(c, 0, 0, 432, 1032, 58, colours, 'rgb(255 255 255 / 0.6)')
    fan(c, 190, 420, 250, -0.5, right ? ['#fff', '#8a67c0'] : ['#fff', '#f0533f'])
    fan(c, 236, 900, 270, -0.25, ['#fbe9b0', '#f3a93c'])
    hexagon(c, 120, 560, 60, '#63bf8a', '#fff')
    hexagon(c, 300, 130, 74, right ? '#f7a23b' : '#3fa7d6', '#fff')
    for (const [x, y, r] of [[90, 120, 42], [330, 540, 38], [70, 760, 46], [360, 970, 34]] as const) petals(c, x, y, r, '#fff')
  })
}

/** The front of the chest under a drum, 0.5 × 0.42 m. */
export function chestArt(mark: CanvasImageSource, colour: string): Texture {
  return painted(800, 672, (c) => {
    const ground = c.createLinearGradient(0, 0, 800, 672)
    ground.addColorStop(0, '#d8301f')
    ground.addColorStop(0.55, '#e8582a')
    ground.addColorStop(1, '#f5b12f')
    c.fillStyle = ground
    c.fillRect(0, 0, 800, 672)
    c.globalAlpha = 0.16
    for (let y = 0; y < 760; y += 78) for (let x = (y / 78) % 2 ? 45 : 0; x < 880; x += 90) hexagon(c, x, y, 40, 'rgb(0 0 0 / 0)', '#fff', 5)
    c.globalAlpha = 1
    // Paper squares in the air.
    for (let i = 0; i < 26; i++) {
      c.save()
      c.translate((i * 337) % 800, (i * 211 + 40) % 672)
      c.rotate(i * 1.3)
      c.fillStyle = RAINBOW[i % RAINBOW.length]
      c.fillRect(-11, -11, 22, 22)
      c.restore()
    }
    hexagon(c, 400, 340, 232, '#fff', '#2b1512', 20)
    hexagon(c, 400, 340, 196, colour, '#2b1512', 8)
    c.save()
    c.beginPath()
    c.arc(400, 340, 150, 0, Math.PI * 2)
    c.clip()
    c.drawImage(mark, 236, 176, 328, 328)
    c.restore()
  })
}

/** The console between the drums, 0.2 × 0.3 m: a speaker, the card's place. */
export function consoleArt(): Texture {
  return painted(400, 600, (c) => {
    waves(c, 0, 0, 400, 600, 44, ['#f7a23b', '#f6d64a', '#f0533f'], 'rgb(255 255 255 / 0.5)')
    c.fillStyle = '#18181c'
    c.beginPath()
    c.arc(200, 330, 128, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#3c3c44'
    for (let y = 214; y < 450; y += 18) for (let x = 84; x < 320; x += 18) if (Math.hypot(x - 200, y - 330) < 116) c.fillRect(x, y, 8, 8)
    c.fillStyle = '#fff'
    c.beginPath()
    c.roundRect(110, 40, 180, 110, 16)
    c.fill()
    c.strokeStyle = '#2f7fb8'
    c.lineWidth = 9
    for (const r of [16, 32, 48]) {
      c.beginPath()
      c.arc(178, 95, r, -0.8, 0.8)
      c.stroke()
    }
    c.fillStyle = '#e8432a'
    c.fillRect(0, 520, 400, 80)
  })
}

/** The bezel round the screen, 0.86 × 0.66 m, white with pale hexagons. */
export function panelArt(): Texture {
  return painted(1032, 1392, (c) => {
    c.fillStyle = '#f1efea'
    c.fillRect(0, 0, 1032, 1392)
    for (let y = 0; y < 1480; y += 104) for (let x = (y / 104) % 2 ? 60 : 0; x < 1100; x += 120) hexagon(c, x, y, 52, 'rgb(0 0 0 / 0)', '#dcd8cf', 6)
  })
}

/** The front of a small sound drum: a mesh in a coloured ring. */
export function speakerArt(colour: string): Texture {
  return painted(256, 256, (c) => {
    c.fillStyle = '#f4ead6'
    c.fillRect(0, 0, 256, 256)
    c.translate(128, 128)
    c.fillStyle = colour
    c.beginPath()
    c.arc(0, 0, 104, 0, Math.PI * 2)
    c.fill()
    c.beginPath()
    c.arc(0, 0, 78, 0, Math.PI * 2)
    c.fillStyle = '#2a2426'
    c.fill()
    c.fillStyle = colour
    for (let y = -72; y <= 72; y += 12) for (let x = -72; x <= 72; x += 12) if (Math.hypot(x, y) < 72) c.fillRect(x - 3, y - 3, 6, 6)
    c.strokeStyle = '#f4ead6'
    c.lineWidth = 7
    c.beginPath()
    c.arc(0, 0, 80, 0, Math.PI * 2)
    c.stroke()
  })
}

/** Light on the drum where it was struck: a soft spot, or an arc along the rim. */
export function glowArt(): Texture {
  return painted(128, 128, (c) => {
    const glow = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    glow.addColorStop(0, 'rgb(255 255 255 / 1)')
    glow.addColorStop(0.35, 'rgb(255 255 255 / 0.55)')
    glow.addColorStop(1, 'rgb(255 255 255 / 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, 128, 128)
  })
}

/** Wood staves on the drum's side, under lacquer. */
export function lacquerArt(): Texture {
  return painted(1024, 256, (c) => {
    const ground = c.createLinearGradient(0, 0, 0, 256)
    ground.addColorStop(0, '#e08a34')
    ground.addColorStop(0.5, '#d9702a')
    ground.addColorStop(1, '#b9531c')
    c.fillStyle = ground
    c.fillRect(0, 0, 1024, 256)
    for (let i = 0; i < 260; i++) {
      const x = (i * 397) % 1024
      c.strokeStyle = `rgb(${i % 2 ? '90 36 8' : '255 190 110'} / ${0.03 + ((i * 31) % 10) / 160})`
      c.lineWidth = 1 + (i % 4)
      c.beginPath()
      c.moveTo(x, 0)
      c.bezierCurveTo(x + 9, 90, x - 9, 170, x + 5, 256)
      c.stroke()
    }
  })
}
