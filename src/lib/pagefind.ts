import { checkNetwork } from "@/stores/notices"

import type { CaptionData } from "./caption-search"

export interface PagefindResult {
  id: string
  score: number
  data: () => Promise<CaptionData>
}

export interface PagefindResponse {
  results: PagefindResult[]
  filters: Record<string, Record<string, number>>
}

export interface PagefindSearchOptions {
  filters?: Record<string, string>
  sort?: Record<string, "asc" | "desc">
}

interface PagefindModule {
  options: (options: Record<string, unknown>) => Promise<void>
  init: () => Promise<void>
  filters: () => Promise<Record<string, Record<string, number>>>
  search: (term: string | null, options?: PagefindSearchOptions) => Promise<PagefindResponse | null>
  preload: (term: string, options?: PagefindSearchOptions) => Promise<void>
  destroy: () => Promise<void>
}

const BASE = "/pagefind/"

let current: Promise<PagefindModule> | null = null
let attempt = 0
let generation = 0
let loadedHash: string | null = null

const entryHash = async (): Promise<string | null> => {
  const response = await fetch(`${BASE}pagefind-entry.json`, { cache: "no-store" })
  if (!response.ok) throw new Error(`pagefind-entry.json ${response.status}`)
  const entry = (await response.json()) as { languages?: Record<string, { hash?: string }> }
  return Object.values(entry.languages ?? {})
    .map(language => language.hash ?? "")
    .join(",")
}

const EMPTY_LIBRARY: PagefindModule = {
  options: async () => {},
  init: async () => {},
  filters: async () => ({}),
  search: async () => ({ results: [], filters: {} }),
  preload: async () => {},
  destroy: async () => {},
}

const load = async (): Promise<PagefindModule> => {
  const url = `${BASE}pagefind.js?r=${attempt}`
  const [hash, instance] = await Promise.all([
    entryHash(),
    import(/* webpackIgnore: true */ url) as Promise<PagefindModule>,
  ])
  if (hash === "") {
    loadedHash = hash
    return EMPTY_LIBRARY
  }
  try {
    await instance.options({ basePath: BASE })
    await instance.init()
    await instance.filters()
    loadedHash = hash
    return instance
  } catch (error) {
    await instance.destroy().catch(() => {})
    throw error
  }
}

const reset = async () => {
  const stale = current
  current = null
  attempt++
  generation++
  loadedHash = null
  await stale?.then(instance => instance.destroy()).catch(() => {})
}

const pagefind = () => {
  current ??= load().catch(error => {
    current = null
    attempt++
    throw error
  })
  return current
}

const redeployed = async () => {
  if (!current || loadedHash === null) return false
  const hash = await entryHash().catch(() => null)
  if (hash === null || hash === loadedHash) return false
  await reset()
  return true
}

export const refreshIfRedeployed = () => void redeployed()

export const pagefindGeneration = () => generation

export const recoverAfterFailure = async () => {
  if (!(await checkNetwork())) await reset()
  else await redeployed()
}

export const preloadCaptions = (term: string) => {
  if (!term.trim()) return
  void pagefind()
    .then(instance => instance.preload(term))
    .catch(() => {})
}

export const searchCaptions = async (
  term: string,
  options?: PagefindSearchOptions,
  { verifyEmpty = true } = {},
): Promise<PagefindResponse> => {
  const response = await (await pagefind()).search(term, options)
  if ((response && response.results.length > 0) || !verifyEmpty) return response ?? { results: [], filters: {} }
  if (!(await checkNetwork())) {
    await reset()
    throw new Error("offline")
  }
  if (await redeployed()) return searchCaptions(term, options)
  return response ?? { results: [], filters: {} }
}

let episodeMap: { generation: number; lines: Promise<Map<string, string>> } | null = null

const buildLineEpisodes = async () => {
  const instance = await pagefind()
  const episodes = (await instance.filters()).episode ?? {}
  const lines = new Map<string, string>()
  for (const slug of Object.keys(episodes))
    for (const result of (await instance.search(null, { filters: { episode: slug } }))?.results ?? [])
      lines.set(result.id, slug)
  const expected = Object.values(episodes).reduce((sum, count) => sum + count, 0)
  if (lines.size !== expected) throw new Error(`pagefind episode map ${lines.size}/${expected}`)
  return lines
}

export const lineEpisodes = () => {
  if (episodeMap?.generation !== generation) {
    const lines = buildLineEpisodes()
    const entry = { generation, lines }
    lines.catch(() => {
      if (episodeMap === entry) episodeMap = null
    })
    episodeMap = entry
  }
  return episodeMap.lines
}
