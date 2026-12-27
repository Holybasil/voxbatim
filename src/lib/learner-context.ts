import { LEARNER_ZONE, dayKey } from "../../shared/day.ts"
import { lemmaKey } from "../../shared/lemma-key.ts"
import { WEAKNESS_NAMES, type Weakness } from "../../shared/weakness.ts"
import { containsForm, mentionsForm } from "./library-search"
import type { Tier } from "./review-history"
import { cardKey } from "./review-plan"

type Relation = "same_word" | "near" | "confusable"

export const MAX_CANDIDATES = 20
export const MAX_BASED_ON = 4

export interface ContextUnit {
  id: string
  slug: string
  sentenceText: string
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

export interface LearnerContext {
  block: string | null
  labels: Map<string, string>
}

const tierText = (tier: Tier | undefined) => tier ?? "not in review yet"

const quote = (text: string) => `“${text}”`

type MatchUnit = Pick<ContextUnit, "lemmaKey" | "lemmaDisplay" | "senseNo" | "searchPatterns">

interface InPlay<Unit extends MatchUnit = MatchUnit> {
  sentence: string
  question?: string
  units: readonly Unit[]
  links: readonly ContextLink[]
}

const presentIn = <Unit extends MatchUnit>(input: Omit<InPlay<Unit>, "links">) => {
  const bySense = new Map<string, Unit[]>()
  for (const unit of input.units) {
    const key = cardKey(unit.lemmaKey, unit.senseNo)
    bySense.set(key, [...(bySense.get(key) ?? []), unit])
  }
  const named = new Set<string>()
  const present = [...bySense.entries()].filter(([, units]) => {
    const forms = [units[0].lemmaDisplay, ...units.flatMap(unit => unit.searchPatterns)]
    const inQuestion = mentionsForm(input.question ?? "", forms)
    if (inQuestion) named.add(units[0].lemmaKey)
    return inQuestion || containsForm(input.sentence, forms)
  })
  return { bySense, present, named }
}

const inPlay = (input: InPlay) => {
  const { present, named } = presentIn(input)
  const presentLemmas = new Set(present.map(([, units]) => units[0].lemmaKey))
  const linked = new Map<string, "near" | "confusable">()
  for (const link of input.links) {
    if (presentLemmas.has(link.lemmaA) && !presentLemmas.has(link.lemmaB)) linked.set(link.lemmaB, link.relation)
    if (presentLemmas.has(link.lemmaB) && !presentLemmas.has(link.lemmaA)) linked.set(link.lemmaA, link.relation)
  }
  const besideNamed = new Set(
    input.links.flatMap(({ lemmaA, lemmaB }) => [
      ...(named.has(lemmaA) ? [lemmaB] : []),
      ...(named.has(lemmaB) ? [lemmaA] : []),
    ]),
  )
  const rankOf = (lemmaKey: string) => (named.has(lemmaKey) ? 0 : besideNamed.has(lemmaKey) ? 1 : 2)
  return { presentLemmas, linked, rankOf }
}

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
  sentence: string
  units: readonly ContextUnit[]
  tiers: ReadonlyMap<string, Tier>
  profile: readonly ContextProfile[]
  passedOver?: readonly PassedOver[]
}): LearnerContext => {
  const labels = new Map<string, string>()
  const { bySense, present } = presentIn(input)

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

  const sections = [
    presentLines.length > 0 ? `<saved_here>\n${presentLines.join("\n")}\n</saved_here>` : "",
    input.passedOver?.length
      ? `<passed_over>\n${input.passedOver.map(entry => `${quote(entry.lemmaKey)} — given on ${entry.times} sentences, not saved`).join("\n")}\n</passed_over>`
      : "",
  ].filter(section => section !== "")

  return { block: sections.length > 0 ? sections.join("\n") : null, labels }
}

const SHORT_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: LEARNER_ZONE })

export const shortDay = (iso: string) => SHORT_DAY.format(new Date(iso))

export const learnerDayKey = (iso: string) => dayKey(new Date(iso))

const relatedCandidates = (input: InPlay<ContextUnit> & { slug: string }) => {
  const { presentLemmas, linked, rankOf } = inPlay(input)
  const seen = new Set<string>()
  return input.units
    .toSorted((a, b) => rankOf(a.lemmaKey) - rankOf(b.lemmaKey))
    .flatMap((unit): { unit: ContextUnit; relation: Relation }[] => {
      if (unit.slug === input.slug && unit.sentenceText === input.sentence) return []
      const relation = presentLemmas.has(unit.lemmaKey) ? "same_word" : linked.get(unit.lemmaKey)
      if (!relation || seen.has(unit.id)) return []
      seen.add(unit.id)
      return [{ unit, relation }]
    })
    .slice(0, MAX_CANDIDATES)
}

export const relatedRecords = (
  input: Parameters<typeof relatedCandidates>[0],
  episodeNames: ReadonlyMap<string, string>,
) => {
  const labels = new Map<string, string>()
  const records = relatedCandidates(input).map(({ unit, relation }) => {
    const episode = episodeNames.get(unit.slug) ?? unit.slug
    const savedOn = dayKey(new Date(unit.createdAt))
    const id = `unit:${unit.id}`
    labels.set(id, `${unit.lemmaDisplay} (saved ${shortDay(unit.createdAt)})`)
    return {
      id,
      text: `“${unit.lemmaDisplay}”${unit.senseZh ? ` (${unit.senseZh})` : ""} — ${relation} — saved ${savedOn} in 《${episode}》 from “${unit.sentenceText}”`,
    }
  })
  return { records, labels }
}

const unprefixed = (id: string) => id.slice(id.indexOf(":") + 1)

export const basedOnLabels = (ids: readonly string[], labels: ReadonlyMap<string, string>) => {
  const byBareId = new Map<string, string>()
  for (const [id, label] of labels) if (!byBareId.has(unprefixed(id))) byBareId.set(unprefixed(id), label)
  return [...new Set(ids.flatMap(id => labels.get(id) ?? byBareId.get(id) ?? []))].slice(0, MAX_BASED_ON)
}
