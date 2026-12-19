import { dayKey, dayStartOf } from "../../shared/day.ts"
import { RECENT_DAYS, addDayKey } from "./mentor-candidates.ts"
import type { DayRow } from "./mentor-daily.ts"
import { digestShadow } from "./shadow-digest.ts"
import { LEARNED_AFTER_DAYS, cardKey } from "./tiers.ts"

export const DAYS_BACK = 7
export const DAY_SUMMARY_VERSION = 3
export const SHADOW_DAY_VERSION = 2
export const DAY_COMMENT_MAX = 3

interface MissedCard {
  lemmaKey: string
  senseNo: number
  display: string
  kind: string | null
  answer: string | null
  referenceZh: string | null
}

export interface DayReview {
  cards: number
  fresh: number
  reviewed: number
  rightFirst: number
  learned: number | null
  learnedKeys: string[]
  missedFirst: MissedCard[]
}

const UNKNOWN_INTERVAL = -1
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

const instantOf = (day, startOf) => startOf(day).toISOString()

export const dayBounds = (day, startOf = dayStartOf) => ({
  from: instantOf(day, startOf),
  until: instantOf(addDayKey(day, 1), startOf),
})

export const weekBounds = (today, startOf = dayStartOf) => {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()
  const start = addDayKey(today, -((weekday + 6) % 7) - RECENT_DAYS)
  const end = addDayKey(start, RECENT_DAYS - 1)
  return { start, end, from: instantOf(start, startOf), until: instantOf(addDayKey(end, 1), startOf) }
}

export const needsWeek = ({ today, overviews, force = false }) => {
  const week = weekBounds(today)
  const label = `${week.start}..${week.end}`
  if (force) return { run: true, reason: `forced (--force-week) for ${label}`, week }
  const done = overviews.some(overview => overview?.week?.start === week.start)
  return done
    ? { run: false, reason: `the week ${label} already has an overview`, week }
    : { run: true, reason: `no overview for the week ${label} yet`, week }
}

export const daysToWrite = ({ today, existing, lastActivity, first, shadowed = new Set() }) => {
  const from = first ?? addDayKey(today, -1)
  const byDay = new Map<string, { updatedAt: string; retry?: boolean; version?: number | null }>(
    existing.map(row => [row.period, row]),
  )
  const days: { day: string; why: string }[] = []
  for (let back = DAYS_BACK; back >= 1; back--) {
    const day = addDayKey(today, -back)
    if (day < from) continue
    const row = byDay.get(day)
    const last = lastActivity[day]
    if (!row) days.push({ day, why: "missing" })
    else if (last && Date.parse(last) > Date.parse(row.updatedAt)) days.push({ day, why: "newer activity" })
    else if (row.retry) days.push({ day, why: "retry" })
    else if ((row.version ?? 1) < SHADOW_DAY_VERSION && shadowed.has(day)) days.push({ day, why: "shadowing" })
  }
  return days.slice(-DAYS_BACK)
}

export const shouldWriteDay = ({ why, failed, bodyProblems }) =>
  bodyProblems.length === 0 && !(failed && (why === "retry" || why === "shadowing"))

const dayOfAt = at => dayKey(new Date(at))

const later = (a, b) => (a === null || Date.parse(b) > Date.parse(a) ? b : a)

const activities = data => [
  ...data.listening.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.completions.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.saves.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.analyses.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.questions.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.practice.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.shadowed.map(row => ({ day: dayOfAt(row.at), at: row.at })),
  ...data.attempts.map(row => ({ day: row.sessionId, at: row.appliedAt })),
]

export const shadowedDays = rows => new Set(rows.map(row => dayOfAt(row.at)))

export const lastActivityByDay = data => {
  const last: Record<string, string> = {}
  for (const { day, at } of activities(data)) last[day] = later(last[day] ?? null, at)
  return last
}

const isKnown = attempt => attempt.intervalBefore !== UNKNOWN_INTERVAL && attempt.intervalAfter !== UNKNOWN_INTERVAL

const crossedLine = attempt =>
  isKnown(attempt) && attempt.intervalBefore <= LEARNED_AFTER_DAYS && attempt.intervalAfter > LEARNED_AFTER_DAYS

const reviewOf = (day, attempts, firstSessions) => {
  const cards = new Map()
  for (const attempt of [...attempts].sort((a, b) => Date.parse(a.appliedAt) - Date.parse(b.appliedAt))) {
    const key = cardKey(attempt.lemmaKey, attempt.senseNo)
    cards.set(key, [...(cards.get(key) ?? []), attempt])
  }
  const known = attempts.some(isKnown)
  const review: DayReview = {
    cards: cards.size,
    fresh: 0,
    reviewed: 0,
    rightFirst: 0,
    learned: known ? 0 : null,
    learnedKeys: [],
    missedFirst: [],
  }
  for (const [key, group] of cards) {
    const [first] = group
    if ((firstSessions.get(key) ?? day) === day) review.fresh += 1
    else review.reviewed += 1
    if (first.grade >= 2) review.rightFirst += 1
    else
      review.missedFirst.push({
        lemmaKey: first.lemmaKey,
        senseNo: first.senseNo,
        display: first.display,
        kind: first.kind ?? null,
        answer: first.answer ?? null,
        referenceZh: first.referenceZh ?? null,
      })
    if (known && group.some(crossedLine)) {
      review.learned! += 1
      review.learnedKeys.push(`${first.lemmaKey}#${first.senseNo}`)
    }
  }
  return review
}

const practiceOf = rows => {
  const byKey = new Map()
  for (const row of rows) {
    if (!row.key) continue
    const entry = byKey.get(row.key) ?? { key: row.key, right: 0, wrong: 0 }
    if (row.correct) entry.right += 1
    else entry.wrong += 1
    byKey.set(row.key, entry)
  }
  return { answered: rows.length, right: rows.filter(row => row.correct).length, byKey: [...byKey.values()] }
}

export const summariseDay = (day, data) => {
  const onDay = rows => rows.filter(row => dayOfAt(row.at) === day)
  const seconds = new Map()
  for (const row of onDay(data.listening)) seconds.set(row.slug, (seconds.get(row.slug) ?? 0) + row.seconds)
  const listened = [...seconds]
    .map(([slug, total]) => ({ slug, seconds: total }))
    .filter(row => row.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds || (a.slug < b.slug ? -1 : 1))
  const practice = onDay(data.practice)
  const attempts = data.attempts.filter(attempt => attempt.sessionId === day)
  return {
    day,
    listened,
    listenedSeconds: listened.reduce((sum, row) => sum + row.seconds, 0),
    finished: [...new Set(onDay(data.completions).map(row => row.slug))],
    review: reviewOf(day, attempts, data.firstSessions),
    saved: onDay(data.saves),
    explained: onDay(data.analyses),
    asked: onDay(data.questions),
    practice: practiceOf(practice),
    shadowed: digestShadow(onDay(data.shadowed).map(row => ({ ...row, day }))),
    lastActivityAt: lastActivityByDay({ ...data, attempts })[day] ?? null,
  }
}

export const isEmptyDay = summary =>
  summary.listenedSeconds === 0 &&
  summary.review.cards === 0 &&
  summary.saved.length === 0 &&
  summary.explained.length === 0 &&
  summary.asked.length === 0 &&
  summary.practice.answered === 0 &&
  summary.shadowed.lines === 0 &&
  summary.finished.length === 0

export interface DaySection {
  text?: string | null
  rows: DayRow[]
}

export interface DayNext {
  textZh: string
  from: string
  overviewId: string | null
  item: {
    kind: string
    word?: string
    profileId?: string | null
    expression?: string
    weakness?: string | null
  }
  label: string
  zh: string | null
}

export const dayBody = ({
  day,
  summary,
  lead = null,
  sections = null,
  next = null,
}: {
  day: string
  summary
  lead?: string | null
  sections?: Record<string, DaySection | null> | null
  next?: DayNext | null
}) => {
  const empty = isEmptyDay(summary)
  return {
    version: DAY_SUMMARY_VERSION,
    day,
    empty,
    lastActivityAt: empty ? null : summary.lastActivityAt,
    lead: empty ? null : lead,
    sections: empty ? null : sections,
    next: empty ? null : next,
    comment: null,
  }
}

const isText = value => typeof value === "string" && value.trim().length > 0

export const DAY_SECTIONS = ["remember", "gotIt", "comeBack"]

const sectionProblems = (name, section) => {
  if (section === null) return []
  if (typeof section !== "object" || !Array.isArray(section.rows) || section.rows.length === 0)
    return [`${name} has no rows`]
  if (!section.rows.every(row => isText(row?.title) && isText(row?.label) && isText(row?.zh)))
    return [`${name} has a row without its title, label or sentence`]
  if (section.text != null && !isText(section.text)) return [`${name} has an empty sentence`]
  return []
}

const nextProblems = next => {
  if (next === null) return []
  const item = next?.item
  const itemOk =
    item?.kind === "expression" ? isText(item.expression) : item?.kind === "shadow" ? isText(item.word) : false
  if (!isText(next.textZh) || !["list", "off"].includes(next.from) || !itemOk || !isText(next.label))
    return ["next step is incomplete"]
  if (next.from === "list" && !isText(next.overviewId)) return ["next step from the list names no overview"]
  return []
}

export const hasDayContent = body =>
  isText(body?.lead) ||
  Boolean(body?.next) ||
  DAY_SECTIONS.some(name => (body?.sections?.[name]?.rows?.length ?? 0) > 0)

export const dayNoteState = body => ({
  retry: body?.empty === false && (body?.version >= 3 ? !hasDayContent(body) : !Array.isArray(body?.comment)),
  version: Number(body?.version ?? 1),
})

export const checkDayBody = body => {
  const problems: string[] = []
  if (body.version !== DAY_SUMMARY_VERSION) problems.push(`version ${body.version}`)
  if (typeof body.day !== "string" || !DAY_KEY.test(body.day)) problems.push(`day ${body.day} is not YYYY-MM-DD`)
  if (typeof body.empty !== "boolean") problems.push("empty is not a boolean")
  if (body.empty && (body.sections !== null || body.next !== null || body.lastActivityAt !== null))
    problems.push("an empty day carries sections, a next step or an activity time")
  if (!body.empty && (typeof body.lastActivityAt !== "string" || Number.isNaN(Date.parse(body.lastActivityAt))))
    problems.push("a day with activity has no activity time")
  if (body.sections !== null)
    for (const name of DAY_SECTIONS) problems.push(...sectionProblems(name, body.sections?.[name] ?? null))
  problems.push(...nextProblems(body.next))
  return problems
}

export const mapLimit = async (items, limit, run) => {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const at = next++
      results[at] = await run(items[at], at)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return results
}
