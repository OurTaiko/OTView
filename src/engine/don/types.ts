// What the play tells the Don, and the Don a page hands the player.

export type DonState = {
  /** Chart time in seconds: the Don's only clock. */
  time: number
  /** The chart's beat at that time (the game's PlaySession.BeatAt): the Don's loops follow it. */
  beat: number
  /** |BPM| at that time. */
  bpm: number
  gogo: boolean
  /** Gauge at or over its clear line; and completely full. */
  clear: boolean
  full: boolean
  combo: number
  /** The kusudama's ball that was hit last is broken, whichever seat did it. */
  ballBroken: boolean
}

/** One judged note, as the play reports it. */
export type DonJudged = {
  /** 0 良, 1 可, 2 不可, 3 a hit on a long note. */
  judgment: number
  /** Nobody pressed (the window passed). */
  missed: boolean
  /** The note's kind as the game numbers them: 1 don, 2 ka, 3 big don, 4 big ka, 5 roll, 6 big roll, 7 balloon, 9 kusudama, 12 mine, 15 ad-lib, 16 kadon. */
  kind: number
  /** This hit popped the balloon, or broke the kusudama. */
  popped: boolean
  /** A long note's end time. */
  end: number
}

/**
 * A Don drawn by someone else, handed to the player to stand beside the lane. The player has no
 * Don of its own: the page that shows the player makes one (the website's `kit/don3d` renderer,
 * made with `externalClock: true`, is one as it is) and dresses it; the player says what it does
 * and when.
 *
 * The Don has no clock of its own. Every time it is given is the chart's, in milliseconds, which
 * starts before zero, stands still (a pause), jumps (a seek) and runs at any speed; nothing moves
 * it but `draw`.
 *
 * While the player has it, the player sizes its canvas (`resize`) and reads the canvas as a
 * texture, so the canvas must keep its picture after it is drawn (WebGL's preserveDrawingBuffer),
 * with premultiplied alpha, and is not put on the page. The picture is laid out as `donFrame`
 * says. The Don stays its maker's: the player never disposes it.
 */
export interface Don {
  readonly canvas: HTMLCanvasElement
  /** The motion running now, by the name it was asked for by; null while the Don cannot be drawn yet. */
  readonly running: string | null
  /** Whether it has a motion of that name. The player does not ask for one it has not. */
  has(name: string): boolean
  /** Starts a motion at `at`. A looping one is what a one-shot goes back to. */
  setMotion(name: string, at?: number): void
  /** Beats a minute of chart time. */
  setBpm(bpm: number): void
  /** Brings it to `at` and the chart's beat then, and draws the canvas if the picture changed. True if it drew. */
  draw(at: number, beat?: number): boolean
  /** The clock was set somewhere else (a seek): the next draw puts a loop at its place in the beat. */
  jumped(): void
  /** The canvas's size in CSS pixels, and the screen's pixel ratio. */
  resize(width: number, height: number, pixelRatio?: number): void
}

/**
 * How the Don's picture is laid out, in units of the 1920×1080 layout (the game's DonView.Create):
 * a square of 640 with the feet in the middle, a fifth of the way up, drawn at the game's size.
 * The website's renderer takes this as its `frame` option.
 */
export const donFrame = { width: 640, height: 640, pivotX: 0.5, pivotY: 0.2, drawScale: 1 } as const
