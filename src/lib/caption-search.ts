import { isoTime } from "./episode-completions"
import { sentenceHref } from "./episode-intent"
import type { Range } from "./site-search"

export const BLOCK_PREVIEW = 3
export const BLOCK_PAGE = 20
export const EPISODE_PAGE = 10

export interface CaptionRef {
  slug: string
  line: number
  n: number
  t: number
  zh: string | null
}

export interface CaptionLine extends CaptionRef {
  id: string
  text: string
  ranges: Range[]
}

export interface CaptionData {
  url: string
  content: string
  locations: number[]
}

const WHOLE = /^\d+$/

export const parseCaptionUrl = (url: string): CaptionRef | null => {
  if (!url.startsWith("/")) return null
  const parsed = new URL(url, "http://x")
  const parts = parsed.pathname.split("/")
  if (parts.length !== 3) return null
  const [, slug, line] = parts
  const n = parsed.searchParams.get("n") ?? ""
  const t = parsed.searchParams.get("t") ?? ""
  if (!slug || !WHOLE.test(line) || !WHOLE.test(n) || !WHOLE.test(t)) return null
  return {
    slug: decodeURIComponent(slug),
    line: Number(line),
    n: Number(n),
    t: Number(t),
    zh: parsed.searchParams.get("zh"),
  }
}

const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu

export const wordRanges = (text: string, locations: number[]): Range[] => {
  const words = [...text.matchAll(/\S+/g)]
  const ranges = new Map<number, Range>()
  for (const location of locations) {
    const word = words[location]
    if (!word || word.index === undefined) continue
    const lead = word[0].length - word[0].replace(/^[^\p{L}\p{N}]+/u, "").length
    const core = word[0].replace(EDGE, "")
    if (!core) continue
    const start = word.index + lead
    ranges.set(start, [start, start + core.length])
  }
  const sorted = [...ranges.values()].sort((a, b) => a[0] - b[0])
  return sorted.reduce<Range[]>((joined, range) => {
    const last = joined.at(-1)
    if (last && /^\s+$/.test(text.slice(last[1], range[0]))) joined[joined.length - 1] = [last[0], range[1]]
    else joined.push(range)
    return joined
  }, [])
}

export const captionLine = (id: string, data: CaptionData): CaptionLine | null => {
  if (!data.locations.length) return null
  const ref = parseCaptionUrl(data.url)
  if (!ref) return null
  return { id, ...ref, text: data.content, ranges: wordRanges(data.content, data.locations) }
}

export const captionHref = ({ slug, text, n }: { slug: string; text: string; n: number }) => sentenceHref(slug, text, n)

const foldWord = (word: string) =>
  word
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]/gu, "")

export const queryWords = (query: string) =>
  query
    .trim()
    .split(/\s+/)
    .filter(word => foldWord(word) !== "")

export const startsWithWord = (data: Pick<CaptionData, "content" | "locations">, word: string) => {
  const folded = foldWord(word)
  const words = [...data.content.matchAll(/\S+/g)].map(match => foldWord(match[0]))
  return data.locations.some(index => words[index]?.startsWith(folded) ?? false)
}

export const isPhraseQuery = (query: string) => {
  const trimmed = query.trim()
  return !trimmed.includes('"') && trimmed.split(/\s+/).length > 1
}

const SHORT_WORD = 3

const QUOTED = /^\s*".+"\s*$/

export const isQuotedQuery = (query: string) => QUOTED.test(query)

export const exactQuery = (words: string) => `"${words.replaceAll('"', "")}"`

export interface CaptionQuery {
  search: string
  wholeLast: string | null
  wholeWords: string[]
}

export const captionQuery = (query: string): CaptionQuery => {
  const term = query.trim()
  const words = queryWords(term)
  const last = words.at(-1)
  if (isQuotedQuery(term) || !last) return { search: term, wholeLast: null, wholeWords: [] }
  const short = foldWord(last).length < SHORT_WORD
  if (short && words.length === 1) return { search: exactQuery(last), wholeLast: null, wholeWords: [] }
  return { search: term, wholeLast: short ? last : null, wholeWords: words }
}

export const keepIds = (ids: readonly string[], sets: readonly ReadonlySet<string>[]) =>
  ids.filter(id => sets.every(set => set.has(id)))

export const countByEpisode = (ids: Iterable<string>, episodes: ReadonlyMap<string, string>) => {
  const counts: Record<string, number> = {}
  for (const id of ids) {
    const slug = episodes.get(id)
    if (slug !== undefined) counts[slug] = (counts[slug] ?? 0) + 1
  }
  return counts
}

export const listenedTimes = (
  progress: readonly { slug: string; updatedAt: string }[],
  completions: readonly { slug: string; finishedAt: string }[],
): Map<string, number> => {
  const finished = new Map(completions.map(row => [row.slug, isoTime(row.finishedAt)]))
  return new Map(
    progress.map(row => [
      row.slug,
      Math.max(isoTime(row.updatedAt), finished.get(row.slug) ?? Number.NEGATIVE_INFINITY),
    ]),
  )
}

export const rankEpisodes = ({
  order,
  titleHits,
  phraseCounts,
  counts,
  wholeCounts,
  listened,
}: {
  order: Map<string, number>
  titleHits: string[]
  phraseCounts: Record<string, number>
  counts: Record<string, number>
  wholeCounts: Record<string, number>
  listened: ReadonlyMap<string, number>
}): string[] => {
  const titled = new Set(titleHits.filter(slug => order.has(slug)))
  const slugs = new Set([...titled, ...Object.keys(counts).filter(slug => order.has(slug) && counts[slug] > 0)])
  const key = (slug: string) => {
    const named = titled.has(slug)
    const heard = !named && listened.has(slug)
    return [
      named ? 1 : 0,
      heard ? 1 : 0,
      (wholeCounts[slug] ?? 0) > 0 ? 1 : 0,
      heard ? (listened.get(slug) ?? 0) : 0,
      phraseCounts[slug] ?? 0,
      counts[slug] ?? 0,
      order.get(slug) ?? 0,
    ]
  }
  return [...slugs].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)]
    for (let index = 0; index < ka.length; index++) if (ka[index] !== kb[index]) return kb[index] - ka[index]
    return 0
  })
}

const mergeById = <T extends { id: string }>(first: T[], rest: T[]): T[] => {
  const seen = new Set(first.map(item => item.id))
  return [...first, ...rest.filter(item => !seen.has(item.id) && seen.add(item.id))]
}

export const rankLines = <T extends { id: string }>({
  phrase,
  lines,
  whole,
}: {
  phrase: T[]
  lines: T[]
  whole: ReadonlySet<string> | null
}): T[] =>
  mergeById(
    phrase,
    whole ? [...lines.filter(line => whole.has(line.id)), ...lines.filter(line => !whole.has(line.id))] : lines,
  )
