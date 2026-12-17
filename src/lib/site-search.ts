import MiniSearch, { type SearchOptions, type SearchResult } from "minisearch"

import type { Channel, EpisodeListEntry } from "./channels"
import { SEARCH_MEANINGS_TOO, isMeaningQuery } from "./meaning-query"
import type { Unit } from "./units-store"

export const GROUP_PREVIEW = 5
export const SENTENCE_ONLY_LIMIT = 5

export type Range = readonly [number, number]

export interface Hit<T> {
  item: T
  ranges: Range[]
}

export interface ExpressionHit {
  unit: Unit
  title: string
  sense: string
  sentence: string | null
  titleRanges: Range[]
  senseRanges: Range[]
  sentenceRanges: Range[]
}

export interface LibraryIndex {
  episodes: MiniSearch<EpisodeListEntry>
  channels: MiniSearch<Channel>
  episodeBySlug: Map<string, EpisodeListEntry>
  channelBySlug: Map<string, Channel>
}

export interface ExpressionIndex {
  search: MiniSearch<Unit>
  units: Unit[]
  byId: Map<string, Unit>
}

const SEPARATORS = /[\n\r\p{Z}\p{P}]+/u
const WORD = /[\p{L}\p{N}]+/gu
const fold = (text: string) => text.toLowerCase().replace(/[‘’ʼ`]/g, "'")

export const queryTerms = (query: string): string[] => {
  const terms = fold(query).split(SEPARATORS).filter(Boolean)
  return terms.length > 1 ? terms.filter(term => term.length > 1) : terms
}

const SEARCH_OPTIONS: SearchOptions = {
  prefix: true,
  fuzzy: term => (term.length > 3 ? 0.2 : false),
  combineWith: "AND",
}

const titleOf = (unit: Unit) => unit.selectedText ?? unit.sentenceText

export const buildLibraryIndex = (list: EpisodeListEntry[], channels: Channel[]): LibraryIndex => {
  const episodes = new MiniSearch<EpisodeListEntry>({ idField: "slug", fields: ["name"] })
  episodes.addAll(list)
  const channelSearch = new MiniSearch<Channel>({ idField: "channelSlug", fields: ["publisher"] })
  channelSearch.addAll(channels)
  return {
    episodes,
    channels: channelSearch,
    episodeBySlug: new Map(list.map(entry => [entry.slug, entry])),
    channelBySlug: new Map(channels.map(channel => [channel.channelSlug, channel])),
  }
}

export const buildExpressionIndex = (units: Unit[]): ExpressionIndex => {
  const search = new MiniSearch<Unit>({
    fields: ["selected", "lemma", "sentence"],
    extractField: (unit, field) => {
      if (field === "id") return unit.id
      if (field === "selected") return unit.selectedText ?? ""
      if (field === "lemma") return unit.enrich?.lemmaDisplay ?? ""
      return unit.sentenceText
    },
  })
  search.addAll(units)
  return { search, units, byId: new Map(units.map(unit => [unit.id, unit])) }
}

export const highlightRanges = (text: string, terms: string[], matched: string[]): Range[] => {
  if (!terms.length) return []
  const ranges: Range[] = []
  for (const match of text.matchAll(WORD)) {
    const word = fold(match[0])
    const prefix = terms.find(term => word.startsWith(term))
    if (prefix && (matched.includes(word) || word === prefix)) {
      ranges.push([match.index, match.index + prefix.length])
    } else if (matched.includes(word)) {
      ranges.push([match.index, match.index + match[0].length])
    }
  }
  return ranges
}

const substringRanges = (text: string, needle: string): Range[] => {
  if (!needle) return []
  const ranges: Range[] = []
  const haystack = fold(text)
  let at = haystack.indexOf(needle)
  while (at !== -1) {
    ranges.push([at, at + needle.length])
    at = haystack.indexOf(needle, at + needle.length)
  }
  return ranges
}

const startsFirst = <T>(hits: T[], textOf: (hit: T) => string, query: string): T[] => {
  const needle = fold(query.trim())
  const rank = (hit: T) => (fold(textOf(hit)).startsWith(needle) ? 0 : 1)
  return hits
    .map((hit, order) => ({ hit, order }))
    .sort((a, b) => rank(a.hit) - rank(b.hit) || a.order - b.order)
    .map(({ hit }) => hit)
}

const run = <T>(index: MiniSearch<T>, query: string): { results: SearchResult[]; terms: string[] } => {
  const terms = queryTerms(query)
  if (!terms.length) return { results: [], terms }
  return { results: index.search(terms.join(" "), SEARCH_OPTIONS), terms }
}

export const searchLibrary = (
  index: LibraryIndex,
  query: string,
): { episodes: Hit<EpisodeListEntry>[]; channels: Hit<Channel>[] } => {
  const episodeRun = run(index.episodes, query)
  const episodes = episodeRun.results.flatMap(result => {
    const item = index.episodeBySlug.get(result.id)
    return item ? [{ item, ranges: highlightRanges(item.name, episodeRun.terms, result.terms) }] : []
  })
  const channelRun = run(index.channels, query)
  const channels = channelRun.results.flatMap(result => {
    const item = index.channelBySlug.get(result.id)
    return item ? [{ item, ranges: highlightRanges(item.publisher, channelRun.terms, result.terms) }] : []
  })
  return {
    episodes: startsFirst(episodes, hit => hit.item.name, query),
    channels: startsFirst(channels, hit => hit.item.publisher, query),
  }
}

const newestFirst = (a: Unit, b: Unit) => b.createdAt.localeCompare(a.createdAt)

const expressionHit = (unit: Unit, terms: string[], matched: string[]): ExpressionHit => {
  const title = titleOf(unit)
  const sentence = unit.selectedText === null ? null : unit.sentenceText
  return {
    unit,
    title,
    sense: unit.enrich?.senseZh ?? "",
    sentence,
    titleRanges: highlightRanges(title, terms, matched),
    senseRanges: [],
    sentenceRanges: sentence ? highlightRanges(sentence, terms, matched) : [],
  }
}

const meaningHits = (index: ExpressionIndex, trimmed: string): ExpressionHit[] => {
  const needle = fold(trimmed)
  return index.units
    .filter(unit => fold(unit.enrich?.senseZh ?? "").includes(needle))
    .sort(newestFirst)
    .map(unit => ({
      ...expressionHit(unit, [], []),
      senseRanges: substringRanges(unit.enrich?.senseZh ?? "", needle),
    }))
}

export const searchExpressions = (
  index: ExpressionIndex,
  query: string,
  meaningsToo = SEARCH_MEANINGS_TOO,
): ExpressionHit[] => {
  const trimmed = query.trim()
  if (!trimmed) return []
  if (isMeaningQuery(trimmed)) return meaningHits(index, trimmed)

  const { results, terms } = run(index.search, trimmed)
  const direct: ExpressionHit[] = []
  const sentenceOnly: { unit: Unit; matched: string[] }[] = []
  for (const result of results) {
    const unit = index.byId.get(result.id)
    if (!unit) continue
    const fields = new Set(Object.values(result.match).flat())
    const onlySentence = fields.size === 1 && fields.has("sentence")
    if (onlySentence || unit.selectedText === null) sentenceOnly.push({ unit, matched: result.terms })
    else direct.push(expressionHit(unit, terms, result.terms))
  }

  const recent = sentenceOnly
    .sort((a, b) => newestFirst(a.unit, b.unit))
    .slice(0, SENTENCE_ONLY_LIMIT)
    .map(({ unit, matched }) => expressionHit(unit, terms, matched))

  const hits = [...startsFirst(direct, hit => hit.title, trimmed), ...recent]
  if (!meaningsToo) return hits
  const found = new Set(hits.map(hit => hit.unit.id))
  return [...hits, ...meaningHits(index, trimmed).filter(hit => !found.has(hit.unit.id))]
}
