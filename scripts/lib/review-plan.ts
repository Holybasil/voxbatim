import { HAS_TRANSLATION } from "../../shared/language.ts"
import { clozeParts, formsOf, latestContent, pickExercise } from "../../shared/review.ts"
import { isMature, isReviewState } from "./review-exercise.ts"
import { chooseSource, lineKey, ownToSentence } from "./review-library.ts"

export const PLAN_VERSION = 1
export const ROUND_LIMIT = 25
export const AHEAD_SIZE = 5
export const NEW_PER_DAY = 10
export const BACKLOG_BLOCKS_NEW = 30
export const AVOID_SENTENCES = 5
export const MIN_WORDS = 4
export const MAX_WORDS = 40

interface ReviewUnit {
  id: string
  slug: string
  lemmaKey: string | null
  senseNo: number
  lemmaDisplay: string | null
  selectedText: string | null
  senseZh: string
  searchPatterns: string[]
  sentenceText: string
  sentenceZh: string | null
  createdAt: string
  contentUpdatedAt: string
}

interface ReviewGroup {
  key: string
  lemmaKey: string
  senseNo: number
  units: ReviewUnit[]
}

export const cardKey = (lemmaKey, senseNo) => `${lemmaKey}\u0000${senseNo}`

export const generatedAttemptId = (sessionId, userId, lemmaKey, senseNo) =>
  `generated:${sessionId}:${userId}:${lemmaKey}:${senseNo}`

const groupUnits = (units: ReviewUnit[]) => {
  const groups = new Map<string, ReviewGroup>()
  for (const unit of units) {
    if (unit.lemmaKey === null || unit.lemmaKey === "" || unit.selectedText === null) continue
    const key = cardKey(unit.lemmaKey, unit.senseNo)
    const group = groups.get(key)
    if (group) group.units.push(unit)
    else groups.set(key, { key, lemmaKey: unit.lemmaKey, senseNo: unit.senseNo, units: [unit] })
  }
  for (const group of groups.values()) group.units.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return groups
}

const toCard = (group: ReviewGroup, row) => {
  const latest = group.units[group.units.length - 1]
  return {
    lemmaKey: group.lemmaKey,
    senseNo: group.senseNo,
    lemmaDisplay: latest.lemmaDisplay ?? latest.selectedText ?? group.lemmaKey,
    senseZh: latestContent(group.units)?.senseZh ?? "",
    forms: formsOf(group.units),
    isNew: row === undefined,
    state: row?.state ?? null,
    rowVersion: row?.rowVersion ?? 0,
  }
}

const ownSentencesOf = (group, library) =>
  group.units
    .filter(unit => library.sentenceExists(unit.slug, unit.sentenceText))
    .map(unit => ({
      unitId: unit.id,
      slug: unit.slug,
      text: unit.sentenceText,
      span: unit.selectedText,
      zh: unit.sentenceZh ?? library.translationOf(unit.slug, unit.sentenceText),
      savedAt: unit.createdAt,
    }))

const firstOwn = (ownSentences, library) =>
  ownSentences[0] ? ownToSentence(ownSentences[0], library.episodeName(ownSentences[0].slug)) : null

const clozeable = (sentence, forms) => clozeParts(sentence.text, sentence.span, forms) !== null

const buildItem = (group, row, input, taken) => {
  const card = toCard(group, row)
  const ownSentences = ownSentencesOf(group, input.library)
  const attempts = input.applied.filter(
    attempt => attempt.lemmaKey === group.lemmaKey && attempt.senseNo === group.senseNo,
  )
  const own = firstOwn(ownSentences, input.library)
  const base = { key: group.key, card, own, generatedId: null, graded: null, dueAt: row?.due.toISOString() ?? null }
  if (own === null) return { ...base, sentence: null, kind: null, missing: true }

  const choice = chooseSource({
    mature: row !== undefined && isMature(row.state, attempts.length),
    own: ownSentences,
    attempts,
    forms: card.forms,
    episodeName: input.library.episodeName,
    library: input.library,
    taken,
  })
  if (choice === null) return { ...base, sentence: null, kind: null, missing: true }
  if (choice.source === "taken") return null
  if (choice.source === "generated" && !HAS_TRANSLATION) {
    const kind =
      own && pickExercise({ source: "own", repeat: false, fuseTripped: false, clozeable: clozeable(own, card.forms) })
    return kind ? { ...base, sentence: own, kind, missing: false } : null
  }
  if (choice.source === "generated") {
    return {
      ...base,
      sentence: null,
      kind: "translate",
      missing: false,
      generatedId: generatedAttemptId(input.sessionId, input.userId, group.lemmaKey, group.senseNo),
    }
  }
  const kind = pickExercise({
    source: choice.source,
    repeat: false,
    fuseTripped: false,
    clozeable: clozeable(choice.sentence, card.forms),
  })
  if (kind === null) return null
  return { ...base, sentence: choice.sentence, kind, missing: false }
}

const reserveFallbacks = (candidates, groups, library, taken) => {
  const reserved = new Set(taken)
  return candidates.map(item => {
    if (item.missing || item.sentence !== null) return item
    const free = ownSentencesOf(groups.get(item.key), library).find(
      sentence => !reserved.has(lineKey(sentence.slug, sentence.text)),
    )
    if (free === undefined) return { ...item, own: null }
    reserved.add(lineKey(free.slug, free.text))
    return { ...item, own: ownToSentence(free, library.episodeName(free.slug)) }
  })
}

export const planDay = (input, ahead = false) => {
  const groups = groupUnits(input.units)
  const rows = new Map(input.cards.map(row => [cardKey(row.lemmaKey, row.senseNo), row]))
  const taken = new Set()
  const takenLines = new Set()
  for (const attempt of input.applied) {
    if (attempt.slug !== null && new Date(attempt.appliedAt) >= input.dayStart) {
      takenLines.add(lineKey(attempt.slug, attempt.sentenceText))
    }
  }
  const candidates: NonNullable<ReturnType<typeof buildItem>>[] = []
  let room = ahead ? AHEAD_SIZE : Math.max(0, ROUND_LIMIT - input.appliedToday)
  let carriedOver = 0
  const admit = item => {
    if (item.missing) {
      if (!ahead) candidates.push(item)
      return
    }
    if (room === 0) {
      if (!ahead) carriedOver++
      return
    }
    room--
    candidates.push(item)
    if (item.sentence?.slug) takenLines.add(lineKey(item.sentence.slug, item.sentence.text))
  }
  const linesFree = () => (room === 0 ? new Set() : takenLines)
  const pushGroup = (group, row) => {
    if (taken.has(group.key)) return null
    taken.add(group.key)
    const item = buildItem(group, row, input, linesFree())
    if (item) admit(item)
    return item
  }
  const pushRow = row => pushGroup(groups.get(cardKey(row.lemmaKey, row.senseNo)), row)

  const live = input.cards
    .filter(row => !row.suspended && groups.has(cardKey(row.lemmaKey, row.senseNo)))
    .sort((a, b) => a.due.getTime() - b.due.getTime())
  const fresh = [...groups.values()]
    .filter(group => !rows.has(group.key))
    .sort((a, b) => a.units[0].createdAt.localeCompare(b.units[0].createdAt))

  if (ahead) {
    for (const group of fresh) {
      if (room === 0) break
      pushGroup(group, undefined)
    }
    for (const row of live) {
      if (room === 0) break
      pushRow(row)
    }
  } else {
    const due = live.filter(row => row.due < input.dayEnd)
    for (const row of due) pushRow(row)
    if (due.filter(row => isReviewState(row.state)).length <= BACKLOG_BLOCKS_NEW) {
      let allowed = Math.max(0, NEW_PER_DAY - input.newToday)
      for (const group of fresh) {
        if (allowed === 0) break
        const item = pushGroup(group, undefined)
        if (item && !item.missing) allowed--
      }
    }
    if (input.appliedToday === 0 && candidates.every(item => item.missing)) return planDay(input, true)
  }

  return { ahead, carriedOver, items: reserveFallbacks(candidates, groups, input.library, takenLines) }
}

export const wantsSentence = item => !item.missing && item.sentence === null

export const reuseSentences = (items, stored, sessionId) => {
  const sentences = new Map()
  const copies: {
    id: string
    sessionId: string
    lemmaKey: string
    senseNo: number
    text: string
    span: string
    zh: string
  }[] = []
  for (const item of items.filter(wantsSentence)) {
    const rows = stored
      .filter(row => row.lemmaKey === item.card.lemmaKey && row.senseNo === item.card.senseNo)
      .sort(
        (a, b) =>
          Number(b.id === item.generatedId) - Number(a.id === item.generatedId) ||
          b.createdAt.localeCompare(a.createdAt),
      )
    const row = rows[0]
    if (!row) continue
    const sentence = { text: row.text, span: row.span, zh: row.zh }
    sentences.set(item.generatedId, sentence)
    if (row.id !== item.generatedId) {
      copies.push({
        id: item.generatedId,
        sessionId,
        lemmaKey: item.card.lemmaKey,
        senseNo: item.card.senseNo,
        ...sentence,
      })
    }
  }
  return { sentences, copies }
}

export const contextItems = (items, units) =>
  items.map(item => {
    const own = units
      .filter(unit => unit.lemmaKey === item.card.lemmaKey && unit.senseNo === item.card.senseNo)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    return {
      key: item.generatedId,
      expression: own[own.length - 1]?.lemmaDisplay ?? item.card.lemmaKey,
      sense_zh: latestContent<ReviewUnit>(own)?.senseZh ?? "",
      avoid: own.slice(-AVOID_SENTENCES).map(unit => unit.sentenceText),
    }
  })

export const contextMessage = items => `<items>\n${JSON.stringify(items)}\n</items>`

export const checkContexts = (keys, answer) => {
  const byKey = new Map<unknown, { sentence_en?: unknown; span?: unknown; translation_zh?: unknown }>(
    (Array.isArray(answer?.items) ? answer.items : []).map(item => [item?.key, item]),
  )
  const written = new Map<string, { text: string; span: string; zh: string }>()
  for (const key of keys) {
    const item = byKey.get(key)
    if (!item || typeof item.sentence_en !== "string" || typeof item.span !== "string") continue
    const text = item.sentence_en.trim()
    const words = text.split(/\s+/).length
    if (item.span === "" || !text.includes(item.span) || words < MIN_WORDS || words > MAX_WORDS) continue
    const zh = typeof item.translation_zh === "string" ? item.translation_zh.trim() : ""
    written.set(key, { text, span: item.span, zh })
  }
  return written
}

export const resolveSentences = (items, sentences) => {
  let carriedOver = 0
  const resolved = items.flatMap(item => {
    if (!wantsSentence(item)) return [item]
    const written = sentences.get(item.generatedId)
    if (written) {
      const sentence = {
        source: "generated",
        slug: null,
        episodeName: null,
        text: written.text,
        span: written.span,
        zh: written.zh,
        unitId: null,
      }
      return [{ ...item, sentence }]
    }
    const own = item.own
    const kind =
      own &&
      pickExercise({ source: "own", repeat: false, fuseTripped: false, clozeable: clozeable(own, item.card.forms) })
    if (!kind) {
      carriedOver++
      return []
    }
    return [{ ...item, sentence: own, kind, generatedId: null }]
  })
  return { items: resolved, carriedOver }
}

const withoutKey = item => {
  const copy = { ...item }
  delete copy.key
  return copy
}

export const planBody = ({ sessionId, dayStart, dayEnd, plannedAt, ahead, carriedOver, items }) => ({
  version: PLAN_VERSION,
  sessionId,
  dayStart: dayStart.toISOString(),
  dayEnd: dayEnd.toISOString(),
  plannedAt: plannedAt.toISOString(),
  limit: ahead ? null : ROUND_LIMIT,
  carriedOver,
  items: items.map(withoutKey),
})
