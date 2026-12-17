import { LEARNER_OFFSET } from "../../shared/day.ts"
import { isRecord } from "../../shared/guards.ts"
import { localDayKey, startOfLocalDay } from "./finished-grid"
import { type RecordsTarget, isDayKey } from "./records"
import { type RecordsTab, tabFromPath, withoutTrailingSlash } from "./records-route"

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const SLUG = /^[A-Za-z0-9-]{1,200}$/
const LEMMA_KEY = /^[\p{L}\p{N}' -]{1,200}$/u
const MAX_SENSE = 99

export type Route =
  | { kind: "episode"; slug: string }
  | { kind: "review" }
  | { kind: "records"; target: RecordsTarget; tab: RecordsTab | null }
  | { kind: "channel"; channelSlug: string }
  | { kind: "episode-notes"; slug: string }
  | { kind: "home" }
  | { kind: "episodes" | "channels" | "notes" }

export interface ReviewCardRef {
  lemmaKey: string
  senseNo: number
  day: string
}

export type Place =
  | { kind: "episode"; slug: string }
  | { kind: "review"; day: string; card: ReviewCardRef | null }
  | { kind: "records"; target: RecordsTarget }
  | { kind: "home" | "episodes" | "channels" | "notes" }

const RECORDS = /^\/records\/(?:(week)\/)?(\d{4}-\d{2}-\d{2})(?:\/([a-z]+))?$/

export const routeOf = (pathname: string): Route | null => {
  const path = withoutTrailingSlash(pathname)
  if (path === "/") return { kind: "home" }
  if (path === "/episodes") return { kind: "episodes" }
  if (path === "/channels") return { kind: "channels" }
  const channel = /^\/channels\/([^/]+)$/.exec(path)
  if (channel) {
    const channelSlug = decodeURIComponent(channel[1])
    return SLUG.test(channelSlug) ? { kind: "channel", channelSlug } : { kind: "channels" }
  }
  if (path === "/notes") return { kind: "notes" }
  const notes = /^\/notes\/([^/]+)$/.exec(path)
  if (notes) {
    const slug = decodeURIComponent(notes[1])
    return SLUG.test(slug) ? { kind: "episode-notes", slug } : { kind: "notes" }
  }
  if (path === "/review") return { kind: "review" }
  const records = RECORDS.exec(path)
  if (records) {
    const [, week, day, tab] = records
    const named = tab === undefined ? null : tabFromPath(path)
    if (tab !== undefined && named === null) return null
    return {
      kind: "records",
      target: week ? { kind: "week", start: day } : { kind: "day", day },
      tab: named,
    }
  }
  const episode = /^\/podcasts\/([^/]+)$/.exec(path)
  if (episode) {
    const slug = decodeURIComponent(episode[1])
    return SLUG.test(slug) ? { kind: "episode", slug } : null
  }
  return null
}

const today = () => localDayKey(startOfLocalDay(new Date()))

export const placeOf = (pathname: string, card: ReviewCardRef | null, reviewDay: string | null): Place => {
  const route = routeOf(pathname)
  if (!route) return { kind: "home" }
  switch (route.kind) {
    case "episode":
      return route
    case "review":
      return {
        kind: "review",
        day: card?.day ?? reviewDay ?? today(),
        card: card ? { lemmaKey: card.lemmaKey, senseNo: card.senseNo, day: card.day } : null,
      }
    case "records":
      return { kind: "records", target: route.target }
    case "channel":
      return { kind: "channels" }
    case "episode-notes":
      return { kind: "notes" }
    default:
      return { kind: route.kind }
  }
}

export const scopeOf = (place: Place) => {
  switch (place.kind) {
    case "episode":
      return `episode:${place.slug}`
    case "review":
      return place.card
        ? `review:${place.card.lemmaKey}:${place.card.senseNo}:${place.card.day}`
        : `review:${place.day}`
    case "records":
      return place.target.kind === "day" ? `records:day:${place.target.day}` : `records:week:${place.target.start}`
    default:
      return place.kind
  }
}

export const greeting = (name: string) => {
  const first = name.trim().split(/\s+/)[0]
  return first ? `Hi, ${first}` : "Hi"
}

export const scopeSessionId = (userId: string, scope: string) => `main-${userId}:${scope}`

export const historySince = (dayStart: Date) => new Date(dayStart.getTime() - DAY_MS)

export const parseCardRef = (value: unknown): ReviewCardRef | null | undefined => {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const { lemmaKey, senseNo, day } = value
  if (typeof lemmaKey !== "string" || !LEMMA_KEY.test(lemmaKey)) return undefined
  if (!Number.isInteger(senseNo) || (senseNo as number) < 0 || (senseNo as number) > MAX_SENSE) return undefined
  if (!isDayKey(day)) return undefined
  return { lemmaKey, senseNo: senseNo as number, day }
}

const parseTarget = (value: unknown): RecordsTarget | null => {
  if (!isRecord(value)) return null
  if (value.kind === "day" && isDayKey(value.day)) return { kind: "day", day: value.day }
  if (value.kind === "week" && isDayKey(value.start)) return { kind: "week", start: value.start }
  return null
}

export const dayOfStart = (dayStart: Date) =>
  new Date(dayStart.getTime() + Math.max(12, LEARNER_OFFSET) * HOUR_MS).toISOString().slice(0, 10)

export const parsePlace = (value: unknown, fallbackDay: string | null = null): Place | null => {
  if (!isRecord(value)) return null
  switch (value.kind) {
    case "episode":
      return typeof value.slug === "string" && SLUG.test(value.slug) ? { kind: "episode", slug: value.slug } : null
    case "review": {
      const card = parseCardRef(value.card ?? null)
      const day = value.day === undefined ? (card?.day ?? fallbackDay) : value.day
      if (card === undefined || !isDayKey(day) || (card && card.day !== day)) return null
      return { kind: "review", day, card }
    }
    case "records": {
      const target = parseTarget(value.target)
      return target ? { kind: "records", target } : null
    }
    case "home":
    case "episodes":
    case "channels":
    case "notes":
      return { kind: value.kind }
    default:
      return null
  }
}
