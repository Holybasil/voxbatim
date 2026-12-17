const ALWAYS = new Set(["um", "uh", "erm", "hmm"])
const PAIRS = [
  ["you", "know"],
  ["i", "mean"],
]

const bare = (word: string) => word.toLowerCase().replace(/[^a-z0-9']/g, "")
const endsInPunctuation = (word: string) => /[,.;:!?…—-]$/.test(word)
const endsInComma = (word: string) => /[,;—-]$/.test(word)

export const markFillers = (text: string): boolean[] => {
  const words = text.split(/\s+/).filter(Boolean)
  const flags = words.map(word => ALWAYS.has(bare(word)))
  const afterBreak = (i: number) => i === 0 || endsInComma(words[i - 1])

  words.forEach((word, i) => {
    const next = words[i + 1]
    if (
      next !== undefined &&
      afterBreak(i) &&
      endsInPunctuation(next) &&
      PAIRS.some(([a, b]) => bare(word) === a && bare(next) === b)
    ) {
      flags[i] = true
      flags[i + 1] = true
    }
    if (bare(word) === "like" && i > 0 && endsInComma(words[i - 1]) && /,$/.test(word)) flags[i] = true
    if (next !== undefined && bare(word) !== "" && bare(word) === bare(next)) flags[i] = true
  })
  return flags
}
