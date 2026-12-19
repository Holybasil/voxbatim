import { tokensOf } from "./library-matches.ts"
import { TIER_RANK, cardKey } from "./tiers.ts"

export const RECENT_DAYS = 7
export const PRACTISE_MAX = 5
export const REASONS_SHOWN = 2

const DAY_MS = 86_400_000

export const addDayKey = (key, days) =>
  new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

export const recentMisses = (attempts, { start, end }) => {
  const misses = new Map()
  for (const attempt of attempts) {
    if (attempt.grade !== 1 || attempt.sessionId < start || attempt.sessionId > end) continue
    const key = cardKey(attempt.lemmaKey, attempt.senseNo)
    const days = misses.get(key) ?? new Set()
    days.add(attempt.sessionId)
    misses.set(key, days)
  }
  return new Map([...misses].map(([key, days]) => [key, [...days].sort()]))
}

export const isSettled = (key, misses, tiers) =>
  !misses.has(key) && (TIER_RANK[tiers.get(key)] ?? -1) >= TIER_RANK.sticking

const missedText = n =>
  n === 1 ? "Missed once in review" : n === 2 ? "Missed twice in review" : `Missed ${n} times in review`

export const expressionReasons = ({ missDays, spoken, episodes, confusables }) =>
  [
    missDays > 0 ? missedText(missDays) : null,
    confusables.length > 0 ? `Easy to mix up with ${confusables[0]}` : null,
    spoken ? "Common in conversation" : null,
    episodes > 1 ? `Saved in ${episodes} episodes` : null,
  ]
    .filter(reason => reason !== null)
    .slice(0, REASONS_SHOWN)

const byRank = (a, b) =>
  b.missDays - a.missDays ||
  Number(b.spoken) - Number(a.spoken) ||
  b.episodes - a.episodes ||
  (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0)

export const rankPractise = ({ profile, misses, tiers, units, links, names, max = PRACTISE_MAX + 2 }) => {
  const saved = new Map()
  for (const unit of units) {
    const key = cardKey(unit.lemmaKey, unit.senseNo)
    const slugs = saved.get(key) ?? new Set()
    slugs.add(unit.slug)
    saved.set(key, slugs)
  }
  const savedLemmas = new Set(units.map(unit => unit.lemmaKey))
  const lemmaNames = new Map(units.map(unit => [unit.lemmaKey, names.get(cardKey(unit.lemmaKey, unit.senseNo))]))
  const confusablesOf = lemmaKey =>
    links
      .filter(link => link.relation === "confusable" && (link.lemmaA === lemmaKey || link.lemmaB === lemmaKey))
      .map(link => (link.lemmaA === lemmaKey ? link.lemmaB : link.lemmaA))
      .filter(other => savedLemmas.has(other))
      .sort()
      .map(other => lemmaNames.get(other) ?? other)

  const candidates: {
    entry: (typeof profile)[number]
    missDays: number
    spoken: boolean
    episodes: number
    sortKey: string
    reasons: string[]
  }[] = []
  const listed = new Set()
  for (const entry of profile) {
    if (entry.kind !== "expression" || !entry.problem || !entry.weakness) continue
    const key = cardKey(entry.lemmaKey, entry.senseNo)
    if (!saved.has(key) || listed.has(key) || isSettled(key, misses, tiers)) continue
    listed.add(key)
    const missDays = misses.get(key)?.length ?? 0
    const spoken = entry.spoken === true
    const episodes = saved.get(key).size
    candidates.push({
      entry,
      missDays,
      spoken,
      episodes,
      sortKey: key,
      reasons: expressionReasons({ missDays, spoken, episodes, confusables: confusablesOf(entry.lemmaKey) }),
    })
  }

  return candidates
    .sort(byRank)
    .slice(0, max)
    .map(({ entry, reasons }) => ({
      kind: "expression",
      profileId: entry.id,
      lemmaKey: entry.lemmaKey,
      senseNo: entry.senseNo,
      weakness: entry.weakness,
      confusedWith: entry.confusedWith ?? null,
      reasons,
      missedOn: misses.get(cardKey(entry.lemmaKey, entry.senseNo)) ?? [],
    }))
}

const SECONDS = /^(\d+):(\d+):(\d+)\.(\d+)$/

export const toSeconds = stamp => {
  const match = SECONDS.exec(stamp)
  if (!match) throw new Error(`bad timestamp ${stamp}`)
  const [, h, m, s, frac] = match
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${frac}`)
}

const containsNeedle = (tokens, needle) => {
  outer: for (let at = 0; at + needle.length <= tokens.length; at++) {
    for (let i = 0; i < needle.length; i++) if (tokens[at + i] !== needle[i]) continue outer
    return true
  }
  return false
}

const needlesOf = forms => forms.map(tokensOf).filter(tokens => tokens.length > 0)

export const lineHasForm = (tokens, forms) => needlesOf(forms).some(needle => containsNeedle(tokens, needle))

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export const locateForm = (sentence, form) => {
  const words = tokensOf(form)
  if (words.length === 0) return null
  const body = words.map(word => escapeRegex(word).replace(/'/g, "['‘’ʼ`]")).join("[^\\p{L}\\p{N}]+")
  const match = new RegExp(`(?<![\\p{L}\\p{N}'’])${body}(?![\\p{L}\\p{N}])`, "iu").exec(sentence)
  return match ? match[0] : null
}

export const lineKey = (slug, text) => `${slug}\u0000${text}`

const GOOD_LENGTH = { min: 40, max: 220 }

interface SentenceHit {
  slug: string
  text: string
  span: string
}

export const findSentences = (lines, forms, { exclude, limit, distinct = false }) => {
  const hits: SentenceHit[] = []
  for (const line of lines) {
    if (exclude.has(lineKey(line.slug, line.text)) || !lineHasForm(line.tokens, forms)) continue
    const span = forms.map(form => locateForm(line.text, form)).find(Boolean)
    if (span) hits.push({ slug: line.slug, text: line.text, span })
  }
  const fits = hit => hit.text.length >= GOOD_LENGTH.min && hit.text.length <= GOOD_LENGTH.max
  const ranked = hits.sort(
    (a, b) => Number(fits(b)) - Number(fits(a)) || Math.abs(a.text.length - 100) - Math.abs(b.text.length - 100),
  )
  const picked: SentenceHit[] = []
  const slugs = new Set<string>()
  for (const hit of ranked) {
    if (picked.length >= limit) break
    if (slugs.has(hit.slug)) continue
    slugs.add(hit.slug)
    picked.push(hit)
  }
  for (const hit of distinct ? [] : ranked) {
    if (picked.length >= limit) break
    if (!picked.includes(hit)) picked.push(hit)
  }
  return picked
}
