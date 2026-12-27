import { lemmaKey } from "../../shared/lemma-key.ts"
import { containsWords, tokensOf } from "../../shared/review.ts"
import type { LinkMap } from "./expression-links"
import { newestOf, relatedOf } from "./related-expressions"
import type { Unit } from "./units-store"

export const SAVED_BEFORE_KINDS = ["same", "confusable", "near"] as const

export type SavedBeforeKind = (typeof SAVED_BEFORE_KINDS)[number]

export interface SavedBeforeItem {
  unit: Unit
  title: string
}

export type SavedBefore = Record<SavedBeforeKind, SavedBeforeItem[]>

const SHOWN_NEAR = 2

const FUNCTION_WORDS =
  "a an the of to in on at for from with by as into out up down off over about through around back away together apart across and or but not no so if than i you he she we they it me him her us them my your his our their its this that these those what which who how when where why there here some any all one be is are was were been am do did done have has had can could will would should may might must get got go went gone make made take took taken put come came give gave given keep kept let set bring say said very just like kind sort thing way something"

const stem = (word: string) =>
  word
    .replace(/'s?$/, "")
    .replace(/(?<=..)(?:ing|ed|es|s)$/, "")
    .replace(/(?<=..)i$/, "y")
    .replace(/(.)\1$/, "$1")
    .replace(/(?<=..)e$/, "")

const FUNCTION_STEMS = new Set(FUNCTION_WORDS.split(" ").map(stem))

const TAKES_OBJECT = /\b(?:sb|sth|adj|oneself)\b/

const stemsOf = (text: string) => tokensOf(text).map(stem)

export const containsLemma = (text: string, lemma: string) => {
  const needle = stemsOf(lemmaKey(lemma).replace(/\b(?:oneself|do)\b/g, " "))
  if (needle.every(word => FUNCTION_STEMS.has(word))) return false
  if (needle.length === 1 && TAKES_OBJECT.test(lemma)) return false
  return containsWords(stemsOf(text), needle)
}

export const savedBeforeOf = (
  card: { lemmaKey: string; lemma: string },
  line: { slug: string; sentenceText: string },
  units: readonly Unit[],
  map: LinkMap,
): SavedBefore => {
  const elsewhere = units.filter(unit => unit.slug !== line.slug || unit.sentenceText !== line.sentenceText)
  const linked = new Set(
    map.links
      .filter(link => link.relation === "near" || link.relation === "confusable")
      .flatMap(link => (link.a === card.lemmaKey ? [link.b] : link.b === card.lemmaKey ? [link.a] : [])),
  )
  const same = elsewhere.flatMap((unit): SavedBeforeItem[] => {
    if (!unit.enrich || unit.selectedText === null) return []
    const { lemmaKey: key, lemmaDisplay } = unit.enrich
    if (key === card.lemmaKey) return [{ unit, title: lemmaDisplay }]
    if (linked.has(key)) return []
    const contains =
      containsLemma(unit.selectedText, card.lemma) ||
      containsLemma(card.lemma, lemmaDisplay) ||
      containsLemma(lemmaDisplay, card.lemma)
    return contains ? [{ unit, title: unit.selectedText }] : []
  })
  const { near, confusable } = relatedOf(card.lemmaKey, elsewhere, map)
  const isExact = (item: SavedBeforeItem) => Number(item.unit.enrich?.lemmaKey === card.lemmaKey)
  const byNewest = (item: (typeof near)[number]): SavedBeforeItem => ({ unit: newestOf(item.units), title: item.label })
  return {
    same: same.sort((a, b) => isExact(b) - isExact(a) || b.unit.createdAt.localeCompare(a.unit.createdAt)),
    confusable: confusable.map(byNewest),
    near: near.slice(0, SHOWN_NEAR).map(byNewest),
  }
}

export const savedBeforeCount = (found: SavedBefore) =>
  SAVED_BEFORE_KINDS.reduce((sum, kind) => sum + found[kind].length, 0)

export const keepOnce = (cards: readonly { lemmaKey: string; found: SavedBefore }[]): (SavedBefore | null)[] => {
  const keyOf = (item: SavedBeforeItem) => item.unit.enrich?.lemmaKey
  const owner = new Map<string | undefined, number>()
  const claim = (itemsOf: (card: (typeof cards)[number]) => SavedBeforeItem[]) =>
    cards.forEach((card, i) => {
      for (const item of itemsOf(card)) if (!owner.has(keyOf(item))) owner.set(keyOf(item), i)
    })
  claim(({ lemmaKey, found }) => found.same.filter(item => keyOf(item) === lemmaKey))
  for (const kind of SAVED_BEFORE_KINDS) claim(({ found }) => found[kind])
  return cards.map(({ found }, i) => {
    const mine = (item: SavedBeforeItem) => owner.get(keyOf(item)) === i
    if (SAVED_BEFORE_KINDS.every(kind => found[kind].every(mine))) return found
    const kept: SavedBefore = {
      same: found.same.filter(mine),
      confusable: found.confusable.filter(mine),
      near: found.near.filter(mine),
    }
    return savedBeforeCount(kept) > 0 ? kept : null
  })
}
