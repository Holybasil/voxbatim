"use client"

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query"

import { useMemo } from "react"

import {
  BLOCK_PAGE,
  BLOCK_PREVIEW,
  type CaptionLine,
  EPISODE_PAGE,
  captionLine,
  captionQuery,
  countByEpisode,
  exactQuery,
  isPhraseQuery,
  keepIds,
  rankEpisodes,
  rankLines,
} from "@/lib/caption-search"
import { abortable, everyWordFound } from "@/lib/every-word-found"
import {
  type PagefindResponse,
  type PagefindResult,
  lineEpisodes,
  pagefindGeneration,
  recoverAfterFailure,
  searchCaptions,
} from "@/lib/pagefind"

const GC_MS = 30 * 60 * 1000

export const CAPTION_SEARCH_KEY = "caption-search"

interface LineSets {
  keep: ReadonlySet<string> | null
  whole: ReadonlySet<string> | null
}

export interface EpisodeBlock {
  slug: string
  total: number
  phrase: boolean
  sets: LineSets
  lines: CaptionLine[]
}

interface Counts {
  counts: Record<string, number>
  phraseCounts: Record<string, number>
  wholeCounts: Record<string, number>
  sets: LineSets
}

const ALL_LINES: LineSets = { keep: null, whole: null }

const NO_COUNTS: Counts = { counts: {}, phraseCounts: {}, wholeCounts: {}, sets: ALL_LINES }

const common = {
  networkMode: "always",
  staleTime: Infinity,
  gcTime: GC_MS,
  structuralSharing: false,
  retry: false,
} as const

const remembered = (seed: Record<string, PagefindResponse>) => {
  const searches = new Map(Object.entries(seed).map(([query, response]) => [query, Promise.resolve(response)]))
  return (query: string) => {
    const known = searches.get(query)
    if (known) return known
    const search = searchCaptions(query, undefined, { verifyEmpty: false })
    searches.set(query, search)
    return search
  }
}

const idsOf = (response: PagefindResponse) => new Set(response.results.map(result => result.id))

const countLines = async (term: string, signal: AbortSignal): Promise<Counts> => {
  const plan = captionQuery(term)
  const all = await searchCaptions(plan.search)
  abortable(signal)
  if (!all.results.length) return NO_COUNTS
  const search = remembered({ [plan.search]: all })
  if (!(await everyWordFound(term, signal, search))) return NO_COUNTS
  abortable(signal)
  const phraseCounts = isPhraseQuery(term) ? ((await search(exactQuery(term))).filters.episode ?? {}) : {}
  const counts = all.filters.episode ?? {}
  if (!plan.wholeWords.length) return { counts, phraseCounts, wholeCounts: counts, sets: ALL_LINES }
  const exact: PagefindResponse[] = []
  for (const word of plan.wholeWords) {
    abortable(signal)
    exact.push(await search(exactQuery(word)))
  }
  const wordSets = exact.map(idsOf)
  if (wordSets.length === 1)
    return {
      counts,
      phraseCounts,
      wholeCounts: exact[0].filters.episode ?? {},
      sets: { keep: null, whole: wordSets[0] },
    }
  const episodes = await lineEpisodes().catch(async (error: unknown) => {
    await recoverAfterFailure()
    throw error
  })
  abortable(signal)
  const keep = plan.wholeLast ? (wordSets.at(-1) ?? null) : null
  const ids = all.results.map(result => result.id)
  const matched = keep ? keepIds(ids, [keep]) : ids
  const whole = new Set(keepIds(matched, wordSets))
  return {
    counts: keep ? countByEpisode(matched, episodes) : counts,
    phraseCounts,
    wholeCounts: countByEpisode(whole, episodes),
    sets: { keep, whole },
  }
}

const linesOf = async (results: PagefindResult[], signal: AbortSignal) => {
  const lines: CaptionLine[] = []
  try {
    for (const result of results) {
      abortable(signal)
      const line = captionLine(result.id, await result.data())
      if (line) lines.push(line)
    }
  } catch (error) {
    if (!signal.aborted) await recoverAfterFailure()
    throw error
  }
  return lines
}

const BLOCK_CACHE_LIMIT = 200
const blockCache = new Map<string, Promise<PagefindResult[]>>()

const blockResults = (term: string, slug: string, phrase: boolean, sets: LineSets) => {
  const key = `${pagefindGeneration()}\0${term}\0${slug}`
  const cached = blockCache.get(key)
  if (cached) return cached
  if (blockCache.size >= BLOCK_CACHE_LIMIT) blockCache.clear()
  const options = { filters: { episode: slug }, sort: { line: "asc" as const } }
  const results = (async () => {
    const quoted = phrase ? (await searchCaptions(exactQuery(term), options, { verifyEmpty: false })).results : []
    const found = (await searchCaptions(captionQuery(term).search, options)).results
    const { keep, whole } = sets
    return rankLines({ phrase: quoted, lines: keep ? found.filter(result => keep.has(result.id)) : found, whole })
  })()
  results.catch(() => blockCache.delete(key))
  blockCache.set(key, results)
  return results
}

const blockFor = async (term: string, slug: string, counts: Counts, signal: AbortSignal): Promise<EpisodeBlock> => {
  const phrase = Boolean(counts.phraseCounts[slug])
  const { sets } = counts
  if (!counts.counts[slug]) return { slug, total: 0, phrase, sets, lines: [] }
  abortable(signal)
  const results = await blockResults(term, slug, phrase, sets)
  return { slug, total: results.length, phrase, sets, lines: await linesOf(results.slice(0, BLOCK_PREVIEW), signal) }
}

export const useCaptionSearch = ({
  query,
  titleHits,
  order,
  listened,
  enabled,
}: {
  query: string
  titleHits: string[]
  order: Map<string, number>
  listened: ReadonlyMap<string, number>
  enabled: boolean
}) => {
  const term = query.trim()
  const counts = useQuery({
    ...common,
    queryKey: [CAPTION_SEARCH_KEY, term],
    enabled: enabled && term !== "",
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => countLines(term, signal),
  })

  const current = counts.data && !counts.isPlaceholderData ? counts.data : null
  const ranked = useMemo(
    () =>
      current
        ? rankEpisodes({
            order,
            titleHits,
            phraseCounts: current.phraseCounts,
            counts: current.counts,
            wholeCounts: current.wholeCounts,
            listened,
          })
        : null,
    [current, order, titleHits, listened],
  )

  const episodes = useInfiniteQuery({
    ...common,
    queryKey: [CAPTION_SEARCH_KEY, term, "episodes", ranked],
    enabled: enabled && current !== null && ranked !== null,
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const blocks: EpisodeBlock[] = []
      for (const slug of (ranked ?? []).slice(pageParam, pageParam + EPISODE_PAGE)) {
        blocks.push(await blockFor(term, slug, current!, signal))
      }
      return { blocks, total: ranked?.length ?? 0, term }
    },
    getNextPageParam: (last, pages, lastParam) =>
      lastParam + EPISODE_PAGE < last.total ? lastParam + EPISODE_PAGE : undefined,
  })

  return { counts, episodes, term }
}

export const useBlockLines = ({ term, block, enabled }: { term: string; block: EpisodeBlock; enabled: boolean }) =>
  useInfiniteQuery({
    ...common,
    queryKey: [CAPTION_SEARCH_KEY, term, "block", block.slug],
    enabled,
    initialPageParam: BLOCK_PREVIEW,
    queryFn: async ({ pageParam, signal }) => {
      const results = await blockResults(term, block.slug, block.phrase, block.sets)
      return linesOf(results.slice(pageParam, pageParam + BLOCK_PAGE), signal)
    },
    getNextPageParam: (last, pages, lastParam) =>
      lastParam + BLOCK_PAGE < block.total ? lastParam + BLOCK_PAGE : undefined,
  })
