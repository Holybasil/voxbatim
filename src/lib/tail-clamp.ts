const ELLIPSIS = "…"

export const wordPieces = (text: string): string[] => text.match(/\S+\s*/g) ?? []

export const clampedText = (words: readonly string[], count: number): string => {
  if (count >= words.length) return words.join("").trimEnd()
  const kept = words
    .slice(0, count)
    .join("")
    .replace(/[\s.,;:!?|·\-–—]+$/u, "")
  return `${kept}${ELLIPSIS}`
}

export const largestFitting = (total: number, fits: (count: number) => boolean): number => {
  if (fits(total)) return total
  let low = 0
  let high = total - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(middle)) low = middle
    else high = middle - 1
  }
  return low
}
