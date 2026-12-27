import { type LinkMap, RELATIONS, type Relation } from "./expression-links"
import type { Unit } from "./units-store"

export const SHOWN_PER_RELATION = 4

export interface RelatedLemma {
  lemmaKey: string
  label: string
  note: string | null
  units: Unit[]
}

export type Related = Record<Relation, RelatedLemma[]>

export interface ExpressionEntry {
  unitId: string
  lemmaKey: string | null
  via: Relation | null
}

const lemmaOf = (unit: Unit) => (unit.kind === "selection" ? (unit.enrich?.lemmaKey ?? null) : null)

export const unitsByLemma = (units: readonly Unit[]) => {
  const byLemma = new Map<string, Unit[]>()
  for (const unit of units) {
    const lemma = lemmaOf(unit)
    if (lemma) byLemma.set(lemma, [...(byLemma.get(lemma) ?? []), unit])
  }
  return byLemma
}

export const newestOf = (units: readonly Unit[]) =>
  units.reduce((newest, unit) => (unit.createdAt > newest.createdAt ? unit : newest))

export const emptyRelated = (): Related => ({ near: [], related: [], confusable: [], contrast: [] })

type Ranked = RelatedLemma & { rank: number | null }

const byRank = (a: Ranked, b: Ranked) =>
  (a.rank ?? Infinity) - (b.rank ?? Infinity) || newestOf(b.units).createdAt.localeCompare(newestOf(a.units).createdAt)

export const relatedOf = (lemmaKey: string, units: readonly Unit[], map: LinkMap): Related => {
  const byLemma = unitsByLemma(units)
  const seen = new Set<string>()
  const candidates = Object.fromEntries(RELATIONS.map(relation => [relation, []])) as unknown as Record<
    Relation,
    Ranked[]
  >
  for (const link of map.links) {
    if (link.a !== lemmaKey && link.b !== lemmaKey) continue
    const mine = link.a === lemmaKey
    const other = mine ? link.b : link.a
    const others = byLemma.get(other)
    if (other === lemmaKey || seen.has(other) || !others) continue
    seen.add(other)
    candidates[link.relation].push({
      lemmaKey: other,
      label: newestOf(others).enrich!.lemmaDisplay,
      note: mine ? link.noteForA : link.noteForB,
      units: others,
      rank: mine ? link.rankForA : link.rankForB,
    })
  }
  const related = emptyRelated()
  for (const relation of RELATIONS)
    related[relation] = candidates[relation]
      .sort(byRank)
      .slice(0, SHOWN_PER_RELATION)
      .map(({ lemmaKey, label, note, units }) => ({ lemmaKey, label, note, units }))
  return related
}

export const relatedCount = (related: Related) => RELATIONS.reduce((sum, relation) => sum + related[relation].length, 0)

export const intoLanes = <T>(blocks: readonly T[], heights: readonly number[], gap: number): [T[], T[]] => {
  const lanes: [T[], T[]] = [[], []]
  const filled = [0, 0]
  blocks.forEach((block, i) => {
    const lane = filled[1] < filled[0] ? 1 : 0
    lanes[lane].push(block)
    filled[lane] += heights[i] + gap
  })
  return lanes
}

export interface PlacedLanes<Kind extends string = Relation> {
  shape: string
  lanes: Kind[][]
}

export const presentRelations = (related: Related) => RELATIONS.filter(relation => related[relation].length > 0)

export const relatedShape = (related: Related, present: readonly Relation[]) =>
  present.map(relation => `${relation}:${related[relation].map(item => item.lemmaKey).join(",")}`).join("|")

export const placedLanes = <Kind extends string>(
  present: Kind[],
  sizes: readonly number[],
  shape: string,
  wide: boolean,
  placed: PlacedLanes<Kind> | undefined,
): Kind[][] => {
  if (!wide || present.length < 2) return [present]
  if (placed?.shape === shape) return placed.lanes
  return intoLanes(
    present,
    sizes.map(size => size + 1),
    0,
  )
}

export const resolveEntry = (entry: ExpressionEntry, units: readonly Unit[]) => {
  const exact = units.find(unit => unit.id === entry.unitId)
  if (exact) return exact
  if (entry.lemmaKey === null) return undefined
  const same = units.filter(unit => lemmaOf(unit) === entry.lemmaKey)
  return same.length > 0 ? newestOf(same) : undefined
}

export const visibleStack = (stack: readonly ExpressionEntry[], units: readonly Unit[]) =>
  stack.filter(entry => resolveEntry(entry, units) !== undefined)

export const entryOf = (unit: Unit): ExpressionEntry => ({ unitId: unit.id, lemmaKey: lemmaOf(unit), via: null })

export type RecordsTarget = { unitId: string } | { lemmaKey: string; senseNo: number }

export type RecordsMatch = { kind: "unit"; unit: Unit } | { kind: "gone" } | { kind: "unknown" }

export const recordsMatch = (target: RecordsTarget, units: readonly Unit[], reach: string | null): RecordsMatch => {
  const found =
    "unitId" in target
      ? units.filter(unit => unit.id === target.unitId)
      : units.filter(unit => lemmaOf(unit) === target.lemmaKey && unit.senseNo === target.senseNo)
  if (found.length > 0) return { kind: "unit", unit: newestOf(found) }
  return reach === "ok" ? { kind: "gone" } : { kind: "unknown" }
}
