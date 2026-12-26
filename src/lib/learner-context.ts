import { LEARNER_ZONE, dayKey } from "../../shared/day.ts"
import { lemmaKey } from "../../shared/lemma-key.ts"
import { WEAKNESS_NAMES, type Weakness } from "../../shared/weakness.ts"
import { containsForm } from "./library-search"
import type { Tier } from "./review-history"
import { cardKey } from "./review-plan"

export const RELATIONS = ["same_word", "near", "confusable"] as const
export type Relation = (typeof RELATIONS)[number]

export const MAX_SAVED_BEFORE = 4
export const MAX_CANDIDATES = 20
export const MAX_BASED_ON = 4

export interface ContextUnit {
  id: string
  slug: string
  sentenceText: string
  selectedText: string | null
  lemmaKey: string
  lemmaDisplay: string
  senseNo: number
  senseZh: string | null
  searchPatterns: string[]
  createdAt: string
}

export interface ContextProfile {
  id: string
  kind: "expression"
  lemmaKey: string | null
  senseNo: number | null
  problem: string | null
  weakness: Weakness | null
  confusedWith: string | null
  noteZh: string
}

const troubleOf = (entry: ContextProfile) =>
  [
    entry.weakness
      ? `${WEAKNESS_NAMES[entry.weakness]}${entry.confusedWith ? ` (with “${entry.confusedWith}”)` : ""}`
      : null,
    entry.problem,
    entry.noteZh,
  ]
    .filter(part => part !== null)
    .join(", ")

export interface ContextLink {
  lemmaA: string
  lemmaB: string
  relation: "near" | "confusable"
}

export interface Candidate {
  id: string
  unitId: string
  relation: Relation
}

export interface LearnerContext {
  block: string | null
  candidates: Candidate[]
  labels: Map<string, string>
}

export interface Consulted {
  savedBefore: { unitId: string; relation: Relation }[]
  basedOn: string[]
}

const tierText = (tier: Tier | undefined) => tier ?? "not in review yet"

const quote = (text: string) => `“${text}”`

const PASSED_OVER_TIMES = 3

interface PassedOver {
  lemmaKey: string
  times: number
}

export const passedOverFrom = (sentences: readonly (readonly string[])[], saved: ReadonlySet<string>): PassedOver[] => {
  const times = new Map<string, number>()
  for (const lemmas of sentences)
    for (const key of new Set(lemmas.map(lemmaKey)))
      if (key !== "" && !saved.has(key)) times.set(key, (times.get(key) ?? 0) + 1)
  return [...times]
    .filter(([, count]) => count >= PASSED_OVER_TIMES)
    .map(([key, count]) => ({ lemmaKey: key, times: count }))
    .sort((a, b) => b.times - a.times || a.lemmaKey.localeCompare(b.lemmaKey))
}

export const buildLearnerContext = (input: {
  slug: string
  sentence: string
  units: readonly ContextUnit[]
  tiers: ReadonlyMap<string, Tier>
  profile: readonly ContextProfile[]
  links: readonly ContextLink[]
  passedOver?: readonly PassedOver[]
}): LearnerContext => {
  const labels = new Map<string, string>()
  const bySense = new Map<string, ContextUnit[]>()
  for (const unit of input.units) {
    const key = cardKey(unit.lemmaKey, unit.senseNo)
    bySense.set(key, [...(bySense.get(key) ?? []), unit])
  }

  const present = [...bySense.entries()].filter(([, units]) =>
    containsForm(input.sentence, [units[0].lemmaDisplay, ...units.flatMap(unit => unit.searchPatterns)]),
  )
  const presentLemmas = new Set(present.map(([, units]) => units[0].lemmaKey))

  const sensesOf = (lemmaKey: string) => [...bySense.entries()].filter(([, units]) => units[0].lemmaKey === lemmaKey)
  const allLearned = (lemmaKey: string) => sensesOf(lemmaKey).every(([key]) => input.tiers.get(key) === "learned")

  const profileFor = (lemmaKey: string, senseNo: number) =>
    input.profile.find(entry => entry.kind === "expression" && entry.lemmaKey === lemmaKey && entry.senseNo === senseNo)

  const presentLines = present.map(([key, units]) => {
    const unit = units[0]
    const id = `sense:${key.replace("\u0000", "#")}`
    const tier = input.tiers.get(key)
    labels.set(id, `${unit.lemmaDisplay} (${tierText(tier)})`)
    const entry = profileFor(unit.lemmaKey, unit.senseNo)
    const senses = sensesOf(unit.lemmaKey).length
    return [
      `[${id}] ${quote(unit.lemmaDisplay)}`,
      unit.senseZh ? ` — saved sense: ${unit.senseZh}` : "",
      ` — tier: ${tierText(tier)}`,
      senses > 1
        ? allLearned(unit.lemmaKey)
          ? " — every saved sense learned"
          : " — not every saved sense learned"
        : "",
      entry ? ` — trouble before: ${troubleOf(entry)}` : "",
    ].join("")
  })

  const linked = new Map<string, "near" | "confusable">()
  for (const link of input.links) {
    if (presentLemmas.has(link.lemmaA) && !presentLemmas.has(link.lemmaB)) linked.set(link.lemmaB, link.relation)
    if (presentLemmas.has(link.lemmaB) && !presentLemmas.has(link.lemmaA)) linked.set(link.lemmaA, link.relation)
  }

  const candidates: Candidate[] = []
  const candidateLines: string[] = []
  const seenUnits = new Set<string>()
  for (const unit of input.units) {
    if (candidates.length >= MAX_CANDIDATES) break
    if (unit.slug === input.slug && unit.sentenceText === input.sentence) continue
    const relation: Relation | undefined = presentLemmas.has(unit.lemmaKey) ? "same_word" : linked.get(unit.lemmaKey)
    if (!relation || seenUnits.has(unit.id)) continue
    seenUnits.add(unit.id)
    const id = `unit:${unit.id}`
    candidates.push({ id, unitId: unit.id, relation })
    candidateLines.push(
      `[${id}] ${quote(unit.lemmaDisplay)}${unit.senseZh ? ` (${unit.senseZh})` : ""} — ${relation} — saved from ${quote(unit.sentenceText)}`,
    )
  }

  const sections = [
    presentLines.length > 0 ? `<saved_here>\n${presentLines.join("\n")}\n</saved_here>` : "",
    candidateLines.length > 0
      ? `<saved_before_candidates>\n${candidateLines.join("\n")}\n</saved_before_candidates>`
      : "",
    input.passedOver?.length
      ? `<passed_over>\n${input.passedOver.map(entry => `${quote(entry.lemmaKey)} — given on ${entry.times} sentences, not saved`).join("\n")}\n</passed_over>`
      : "",
  ].filter(section => section !== "")

  return { block: sections.length > 0 ? sections.join("\n") : null, candidates, labels }
}

const SHORT_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: LEARNER_ZONE })

export const shortDay = (iso: string) => SHORT_DAY.format(new Date(iso))

export const learnerDayKey = (iso: string) => dayKey(new Date(iso))

export const relatedRecords = (
  input: Parameters<typeof buildLearnerContext>[0],
  episodeNames: ReadonlyMap<string, string>,
) => {
  const context = buildLearnerContext(input)
  const byId = new Map(input.units.map(unit => [unit.id, unit]))
  const labels = new Map<string, string>()
  const records = context.candidates.flatMap(candidate => {
    const unit = byId.get(candidate.unitId)
    if (!unit) return []
    const episode = episodeNames.get(unit.slug) ?? unit.slug
    const savedOn = dayKey(new Date(unit.createdAt))
    labels.set(candidate.id, `${unit.lemmaDisplay} (saved ${shortDay(unit.createdAt)})`)
    return [
      {
        id: candidate.id,
        text: `“${unit.lemmaDisplay}”${unit.senseZh ? ` (${unit.senseZh})` : ""} — ${candidate.relation} — saved ${savedOn} in 《${episode}》 from “${unit.sentenceText}”`,
      },
    ]
  })
  return { records, labels }
}

const unprefixed = (id: string) => id.slice(id.indexOf(":") + 1)

export const basedOnLabels = (ids: readonly string[], labels: ReadonlyMap<string, string>) => {
  const byBareId = new Map<string, string>()
  for (const [id, label] of labels) if (!byBareId.has(unprefixed(id))) byBareId.set(unprefixed(id), label)
  return [...new Set(ids.flatMap(id => labels.get(id) ?? byBareId.get(id) ?? []))].slice(0, MAX_BASED_ON)
}

export const consultedFrom = (
  context: LearnerContext,
  answer: { saved_before: { id: string; relation: string }[]; based_on: string[] },
): Consulted | null => {
  const byId = new Map(context.candidates.map(candidate => [candidate.id, candidate]))
  const savedBefore: Consulted["savedBefore"] = []
  const taken = new Set<string>()
  for (const pick of answer.saved_before) {
    const candidate = byId.get(pick.id)
    if (!candidate || taken.has(candidate.unitId)) continue
    taken.add(candidate.unitId)
    const relation = (RELATIONS as readonly string[]).includes(pick.relation)
      ? (pick.relation as Relation)
      : candidate.relation
    savedBefore.push({ unitId: candidate.unitId, relation })
    if (savedBefore.length >= MAX_SAVED_BEFORE) break
  }
  const consulted = { savedBefore, basedOn: basedOnLabels(answer.based_on, context.labels) }
  return consulted.savedBefore.length === 0 && consulted.basedOn.length === 0 ? null : consulted
}

export const parseConsulted = (value: unknown): Consulted | null => {
  if (typeof value !== "object" || value === null) return null
  const raw = value as { savedBefore?: unknown; basedOn?: unknown }
  const savedBefore = Array.isArray(raw.savedBefore)
    ? raw.savedBefore.flatMap(item => {
        const { unitId, relation } = (item ?? {}) as { unitId?: unknown; relation?: unknown }
        return typeof unitId === "string" && (RELATIONS as readonly unknown[]).includes(relation)
          ? [{ unitId, relation: relation as Relation }]
          : []
      })
    : []
  const basedOn = Array.isArray(raw.basedOn)
    ? raw.basedOn.filter((item): item is string => typeof item === "string")
    : []
  return savedBefore.length === 0 && basedOn.length === 0 ? null : { savedBefore, basedOn }
}

export interface SavedBeforeItem {
  unitId: string
  expression: string
  relation: Relation
  senseZh: string | null
  sentenceText: string
  selectedText: string | null
  tier: Tier | null
}

export const resolveSavedBefore = (
  consulted: Consulted,
  inputs: { units: readonly ContextUnit[]; tiers: ReadonlyMap<string, Tier> },
) => {
  const byId = new Map(inputs.units.map(unit => [unit.id, unit]))
  return consulted.savedBefore.flatMap((pick): SavedBeforeItem[] => {
    const unit = byId.get(pick.unitId)
    if (!unit) return []
    return [
      {
        unitId: unit.id,
        expression: unit.lemmaDisplay,
        relation: pick.relation,
        senseZh: unit.senseZh,
        sentenceText: unit.sentenceText,
        selectedText: unit.selectedText,
        tier: inputs.tiers.get(cardKey(unit.lemmaKey, unit.senseNo)) ?? null,
      },
    ]
  })
}

export const RELATION_LABELS: Record<Relation, string> = {
  same_word: "Same word",
  near: "Similar meaning",
  confusable: "Easy to mix up",
}
