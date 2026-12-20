// What the play tells the Don, and what a page may choose about it.

export type DonState = {
  /** Chart time in seconds. */
  time: number
  /** |BPM| at that time. */
  bpm: number
  gogo: boolean
  /** Gauge at or over its clear line; and completely full. */
  clear: boolean
  full: boolean
  combo: number
  /** Whether the play is running (false: paused, and the Don holds still). */
  playing: boolean
}

/** One judged note, as the play reports it. */
export type DonJudged = {
  /** 0 良, 1 可, 2 不可, 3 a hit on a long note. */
  judgment: number
  /** Nobody pressed (the window passed). */
  missed: boolean
  /** The note's kind as the game numbers them: 1 don, 2 ka, 3 big don, 4 big ka, 5 roll, 6 big roll, 7 balloon, 9 kusudama, 12 mine, 15 ad-lib, 16 kadon. */
  kind: number
  /** For a long note: hits so far, the hits a balloon/kusudama needs, and its end time. */
  hits: number
  needed: number
  end: number
}

/** Parts of a look by the catalog's ids, as a page's address gives them. */
export type DonLookChoice = {
  /** A whole costume; chosen, it is worn instead of a head and a body. */
  costume?: string
  head?: string
  body?: string
  /** The companion; none without it. */
  puchi?: string
  /** Makeup and the background the Don stands in. */
  paint?: string
  background?: string
  /** Body, face and rim as "#RRGGBB"; 1P's without them. */
  colors?: readonly string[]
}

export type DonOptions = {
  /** Default https://net.ourtaiko.org/api/v2/don/catalog */
  catalogUrl?: string
  /** Where the catalog's files are. Default https://distrib.ourtaiko.org/ */
  root?: string
  /** Parts of the look to use instead of the default, by the catalog's ids. */
  look?: DonLookChoice
  /**
   * The screen pixels one unit of the 1920×1080 layout is shown at, asked every frame: the Don is
   * drawn with that many. Without it, the containers' own scale on the stage times the device
   * pixel ratio.
   */
  pixelsPerUnit?: () => number
}
