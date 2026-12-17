export const BLUR_SIDE = 4

const GRID = new RegExp(`^[0-9a-f]{${BLUR_SIDE * BLUR_SIDE * 6}}$`)

export const isCoverBlur = (value: unknown): value is string => typeof value === "string" && GRID.test(value)

export const blurPlaceholder = (grid: string | undefined): "empty" | `data:image/${string}` => {
  if (!isCoverBlur(grid)) return "empty"
  const cells = Array.from({ length: BLUR_SIDE * BLUR_SIDE }, (_, i) => {
    const x = i % BLUR_SIDE
    const y = Math.floor(i / BLUR_SIDE)
    return `<rect x="${x}" y="${y}" width="1" height="1" fill="#${grid.slice(i * 6, i * 6 + 6)}"/>`
  }).join("")
  const inset = 0.5
  const side = BLUR_SIDE - inset * 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${inset} ${inset} ${side} ${side}" preserveAspectRatio="none"><filter id="b" x="0" y="0" width="1" height="1"><feGaussianBlur stdDeviation="0.6"/><feComponentTransfer><feFuncA type="discrete" tableValues="1 1"/></feComponentTransfer></filter><g filter="url(#b)">${cells}</g></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
