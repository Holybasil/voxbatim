import { addDayKey } from "./mentor-candidates.mjs"

const listItems = list =>
  list
    ? [
        ...list.practise
          .filter(row => row.kind === "expression")
          .map(row => ({
            kind: "expression",
            profileId: row.profileId,
            key: row.key,
            title: row.title,
            weakness: row.weakness,
          })),
        ...list.shadow.map(entry => ({ kind: "shadow", word: entry.word })),
      ]
    : []

const isDone = (item, done) => (item.kind === "expression" ? done.rows.has(item.profileId) : done.words.has(item.word))

const metAndMissed = (item, day) => (item.kind === "expression" ? day.missed.has(item.key) : day.dark.has(item.word))

export const NEXT_REST_DAYS = 2

export const listRef = item => (item.kind === "expression" ? `p:${item.profileId}` : `w:${item.word}`)

const shownRef = item => (!item || (item.kind === "expression" && !item.profileId) ? null : listRef(item))

export const nextRotation = (stored, rewriting) => {
  const shown = new Map(
    stored.flatMap(({ day, item }) => (shownRef(item) && !rewriting.includes(day) ? [[day, shownRef(item)]] : [])),
  )
  return {
    recent: day =>
      new Set(Array.from({ length: NEXT_REST_DAYS }, (_, i) => shown.get(addDayKey(day, -(i + 1)))).filter(Boolean)),
    mark: (day, item) => {
      if (shownRef(item)) shown.set(day, shownRef(item))
    },
  }
}

export const listCandidates = ({ list, done, day, recent = new Set() }) => {
  const open = listItems(list).filter(item => !isDone(item, done))
  return {
    missed: open.find(item => metAndMissed(item, day)) ?? null,
    next: open.find(item => !recent.has(listRef(item))) ?? open[0] ?? null,
  }
}

export const offListChoices = ({ day, list, titles }) => {
  const items = listItems(list)
  const listedKeys = new Set(items.filter(item => item.kind === "expression").map(item => item.key))
  const listedWords = new Set(items.filter(item => item.kind === "shadow").map(item => item.word))
  return [
    ...[...day.missed]
      .filter(key => !listedKeys.has(key))
      .map(key => ({ kind: "expression", key, title: titles.get(key) ?? key })),
    ...[...day.dark].filter(word => !listedWords.has(word)).map(word => ({ kind: "shadow", word })),
  ]
}

export const refOf = item => (item.kind === "expression" ? item.key : item.word)

export const chooseNext = ({ candidates, off, picked }) => {
  if (candidates.missed) return { from: "list", item: candidates.missed }
  const chosen = off.find(item => refOf(item) === picked)
  if (chosen) return { from: "off", item: chosen }
  return candidates.next ? { from: "list", item: candidates.next } : null
}
