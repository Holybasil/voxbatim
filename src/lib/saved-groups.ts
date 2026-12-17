import type { Unit } from "@/lib/units-store"

export interface SavedGroup {
  key: string
  slug: string
  sentenceText: string
  sentenceZh: string | null
  sentence: Unit | null
  expressions: Unit[]
  lead: Unit
  savedAt: string
}

const positionIn = (sentenceText: string, unit: Unit) => {
  const at = unit.selectedText === null ? -1 : sentenceText.indexOf(unit.selectedText)
  return at === -1 ? Infinity : at
}

export const groupBySentence = (units: readonly Unit[]): SavedGroup[] => {
  const groups = new Map<string, { sentence: Unit | null; expressions: Unit[] }>()
  for (const unit of units) {
    const key = JSON.stringify([unit.slug, unit.sentenceText])
    const group = groups.get(key) ?? { sentence: null, expressions: [] }
    if (unit.kind === "sentence") group.sentence = unit
    else group.expressions.push(unit)
    groups.set(key, group)
  }

  return [...groups]
    .map(([key, { sentence, expressions }]) => {
      const members = sentence ? [sentence, ...expressions] : expressions
      const first = members[0]
      const ordered = [...expressions].sort(
        (a, b) =>
          positionIn(first.sentenceText, a) - positionIn(first.sentenceText, b) ||
          a.createdAt.localeCompare(b.createdAt),
      )
      return {
        key,
        slug: first.slug,
        sentenceText: first.sentenceText,
        sentenceZh: members.find(unit => unit.sentenceZh)?.sentenceZh ?? null,
        sentence,
        expressions: ordered,
        lead: sentence ?? ordered[0],
        savedAt: members.reduce((latest, unit) => (unit.createdAt > latest ? unit.createdAt : latest), ""),
      }
    })
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export const expressionName = (unit: Unit) => unit.enrich?.lemmaDisplay ?? unit.selectedText ?? ""

export const describeLineRemoval = (units: readonly Unit[]) => {
  const hasExpressions = units.some(unit => unit.kind !== "sentence")
  const isWholeLine = units.some(unit => unit.kind === "sentence")
  const parts = [
    hasExpressions && "All its expressions will be removed as well, from your collection and review.",
    isWholeLine && "Whole lines can't be saved any more, so this line can't be saved again.",
    "Please be careful.",
  ]
  return { title: "Remove this line?", description: parts.filter(Boolean).join(" ") }
}

export const freezeOrder = (groups: readonly SavedGroup[], firstSeen: ReadonlyMap<string, string>) => {
  const fresh = groups.filter(group => !firstSeen.has(group.key))
  const seen = fresh.length === 0 ? firstSeen : new Map([...firstSeen, ...fresh.map(g => [g.key, g.savedAt] as const)])
  const ordered = groups
    .map((group, index) => ({ group, index, at: seen.get(group.key)! }))
    .sort((a, b) => b.at.localeCompare(a.at) || a.index - b.index)
    .map(entry => entry.group)
  return { ordered, seen }
}
