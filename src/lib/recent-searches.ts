import { create } from "zustand"

import type { Reach } from "./pull"

export const RECENT_LIMIT = 10
const STORAGE_KEY = "voxbatim:recent-searches"

export type Recent =
  | { kind: "sentence"; slug: string; text: string; n: number; t: number; zh: string | null }
  | { kind: "episode"; slug: string }
  | { kind: "channel"; channelSlug: string }
  | { kind: "expression"; unitId: string; sub: string }

export const recentKey = (item: Recent) => {
  switch (item.kind) {
    case "sentence":
      return `s\0${item.slug}\0${item.n}\0${item.text}`
    case "episode":
      return `e\0${item.slug}`
    case "channel":
      return `c\0${item.channelSlug}`
    case "expression":
      return `x\0${item.sub}\0${item.unitId}`
  }
}

export const addRecent = (list: Recent[], item: Recent): Recent[] => {
  const key = recentKey(item)
  return [item, ...list.filter(other => recentKey(other) !== key)].slice(0, RECENT_LIMIT)
}

export const removeSentence = (list: Recent[], slug: string, text: string, n: number): Recent[] =>
  list.filter(item => !(item.kind === "sentence" && item.slug === slug && item.text === text && item.n === n))

const isText = (value: unknown): value is string => typeof value === "string" && value !== ""
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0

const parseOne = (value: unknown): Recent | null => {
  if (typeof value !== "object" || value === null) return null
  const item = value as Record<string, unknown>
  switch (item.kind) {
    case "sentence":
      return isText(item.slug) && isText(item.text) && isCount(item.n) && isCount(item.t)
        ? {
            kind: "sentence",
            slug: item.slug,
            text: item.text,
            n: item.n,
            t: item.t,
            zh: isText(item.zh) ? item.zh : null,
          }
        : null
    case "episode":
      return isText(item.slug) ? { kind: "episode", slug: item.slug } : null
    case "channel":
      return isText(item.channelSlug) ? { kind: "channel", channelSlug: item.channelSlug } : null
    case "expression":
      return isText(item.unitId) && isText(item.sub) ? { kind: "expression", unitId: item.unitId, sub: item.sub } : null
    default:
      return null
  }
}

export const parseRecents = (raw: unknown): Recent[] => {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const list: Recent[] = []
  for (const value of raw) {
    const item = parseOne(value)
    if (!item || seen.has(recentKey(item))) continue
    seen.add(recentKey(item))
    list.push(item)
  }
  return list.slice(0, RECENT_LIMIT)
}

export const visibleRecents = (
  list: Recent[],
  {
    slugs,
    channels,
    sub,
    units,
  }: {
    slugs: Set<string>
    channels: Set<string>
    sub: string | null
    units: { reach: Reach | null; ids: Set<string> }
  },
): Recent[] =>
  list.filter(item => {
    switch (item.kind) {
      case "sentence":
      case "episode":
        return slugs.has(item.slug)
      case "channel":
        return channels.has(item.channelSlug)
      case "expression":
        return item.sub === sub && units.reach === "ok" && units.ids.has(item.unitId)
    }
  })

const read = (): Recent[] => {
  try {
    return parseRecents(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]"))
  } catch {
    return []
  }
}

const write = (list: Recent[]) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {}
}

export const useRecentSearches = create<{ items: Recent[] | null }>(() => ({ items: null }))

const update = (change: (list: Recent[]) => Recent[]) => {
  const next = change(useRecentSearches.getState().items ?? read())
  useRecentSearches.setState({ items: next })
  write(next)
}

export const loadRecents = () => {
  if (useRecentSearches.getState().items === null) useRecentSearches.setState({ items: read() })
}

export const rememberRecent = (item: Recent) => update(list => addRecent(list, item))

export const forgetRecentSentence = (slug: string, text: string, n: number) =>
  update(list => removeSentence(list, slug, text, n))

export const clearRecents = () => update(() => [])
