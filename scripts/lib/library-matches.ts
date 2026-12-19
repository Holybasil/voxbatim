interface LibraryLine {
  slug: string
  name: string
  text: string
  tokens: string[]
}

export const RARE_WORD_MAX = 50
export const MATCH_LIMIT = 3

export const tokensOf = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .split(/\s+/)
    .map(word => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean)

export const buildIndex = episodes => {
  const lines: LibraryLine[] = []
  const wordCounts = new Map<string, number>()
  for (const episode of episodes) {
    for (const text of episode.lines) {
      const tokens = tokensOf(text)
      lines.push({ slug: episode.slug, name: episode.name, text, tokens })
      for (const token of tokens) wordCounts.set(token, (wordCounts.get(token) ?? 0) + 1)
    }
  }
  return { lines, wordCounts }
}

const contains = (haystack, needle) => {
  outer: for (let at = 0; at + needle.length <= haystack.length; at++) {
    for (let i = 0; i < needle.length; i++) if (haystack[at + i] !== needle[i]) continue outer
    return true
  }
  return false
}

export const matchability = (forms, wordCounts) => {
  const tokenized = forms.map(tokensOf).filter(tokens => tokens.length > 0)
  if (tokenized.some(tokens => tokens.length > 1)) return { matchable: true, reason: "multiword" }
  const count = Math.max(0, ...tokenized.map(([word]) => wordCounts.get(word) ?? 0))
  return count <= RARE_WORD_MAX
    ? { matchable: true, reason: `rare (${count} in the library)` }
    : { matchable: false, reason: `common (${count} in the library)` }
}

export const findMatches = (index, forms, exclude, limit = MATCH_LIMIT) => {
  const needles = forms.map(tokensOf).filter(tokens => tokens.length > 0)
  const hits = index.lines.filter(
    line =>
      !(line.slug === exclude.slug && line.text === exclude.text) &&
      needles.some(needle => contains(line.tokens, needle)),
  )
  const byLength = [...hits].sort((a, b) => a.text.length - b.text.length)
  const picked: LibraryLine[] = []
  const seen = new Set<string>()
  for (const line of byLength) {
    if (picked.length >= limit) break
    if (seen.has(line.slug)) continue
    seen.add(line.slug)
    picked.push(line)
  }
  for (const line of byLength) {
    if (picked.length >= limit) break
    if (!picked.includes(line)) picked.push(line)
  }
  return { total: hits.length, picked: picked.map(({ slug, name, text }) => ({ slug, name, text })) }
}
