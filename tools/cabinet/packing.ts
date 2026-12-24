export type Rect = { x: number; y: number; width: number; height: number }

/** Places for rectangles in a square, the tallest first, each as far up and left as it goes; null if they do not all go in. */
export function packed(sizes: readonly { width: number; height: number }[], side: number): Rect[] | null {
  const places: Rect[] = new Array(sizes.length)
  // The lower edge of what is there already, from left to right.
  let skyline = [{ x: 0, y: 0, width: side }]
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].height - sizes[a].height || sizes[b].width - sizes[a].width)
  for (const i of order) {
    const { width, height } = sizes[i]
    let best: { x: number; y: number } | null = null
    for (const { x } of skyline) {
      if (x + width > side) continue
      const y = Math.max(...skyline.filter((step) => step.x < x + width && step.x + step.width > x).map((step) => step.y))
      if (y + height <= side && (!best || y < best.y)) best = { x, y }
    }
    if (!best) return null
    const { x, y } = best
    places[i] = { x, y, width, height }
    skyline = skyline.flatMap((step) => {
      const from = Math.max(step.x, x + width)
      return [
        { ...step, width: Math.min(step.width, x - step.x) },
        { ...step, x: from, width: step.x + step.width - from },
      ].filter((part) => part.width > 0)
    })
    skyline.push({ x, y: y + height, width })
    skyline.sort((a, b) => a.x - b.x)
  }
  return places
}
