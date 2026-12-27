import { isRecord } from "../../shared/guards.ts"
import { promptText } from "../../shared/language.ts"
import { transToSeconds } from "../utils"
import { occurrenceAt } from "./episode-intent"
import type { ExpressionLink } from "./expression-links"
import { foldText, mentionsForm } from "./library-search"
import type { ListPage } from "./mentor-list-page"
import { type ListReading, type ListView, MAX_LIST_KEYS, isListName } from "./mentor-list-view"
import type { RecordsPage } from "./mentor-records-page"
import { type Place, type ReviewCardRef, parseCardRef, parsePlace, routeOf, scopeOf } from "./mentor-scope"
import { type RecordsTarget, isDayKey } from "./records"
import type { PlanCard } from "./review-plan"

export const MAX_PAGE_FIELD = 1000
export const MAX_GRADING_ISSUES = 8
export const MAX_FOLLOW_UPS = 2
export const MAX_FOLLOW_UP_LENGTH = 200
export const LINES_BEFORE = 4
export const LINES_AFTER = 1
export const MAX_VISIBLE_LINES = 10

export const PLAIN_PAGES = ["home", "episodes", "channels", "channel", "notes", "episode-notes"] as const

export type PlainPage = (typeof PLAIN_PAGES)[number]

const SLUG = /^[A-Za-z0-9-]{1,200}$/
const NOTE_ID = /^[A-Za-z0-9-]{1,100}$/
const MAX_LIST_TOTAL = 10_000

const MAX_REVIEW_COUNT = 1000

export const REVIEW_STATUSES = ["loading", "preparing", "none_due", "not_started", "in_progress", "finished"] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

export interface ReviewToday {
  day: string
  status: ReviewStatus
  onScreen: number | null
  total: number | null
  answered: number | null
  unsaved: number
  failed: number
}

export const SHOWS = ["all", "unfinished", "finished"] as const
export type Show = (typeof SHOWS)[number]

export interface EpisodeSpot {
  slug: string
  text: string
  occurrence: number
  count?: number
  seen?: { from: number; to: number; at: number }
}

interface CaptionLine {
  text?: string
  startTime: string
}

export interface GradingNote {
  comment: string
  issues: { where: string; why: string }[]
  better: string
}

export interface ReviewAnswer {
  answer: string
  grade: string
  grading: GradingNote | null
}

export interface ReviewCard extends ReviewCardRef {
  attemptId: string
  type: "translate" | "cloze"
  expression: string
  sentence: string
  sentenceZh: string | null
  masked: string | null
  revealed: boolean
  answered: ReviewAnswer | null
}

export interface ReviewOnScreen extends ReviewCardRef {
  attemptId: string
  type: ReviewCard["type"]
  expression: string | null
  sentence: string
  sentenceZh: string | null
  answered: ReviewAnswer | null
}

export const reviewOnScreen = (card: ReviewCard): ReviewOnScreen => {
  const { masked, revealed, ...shown } = card
  if (card.answered) return shown
  const hidden = masked !== null && !revealed
  return {
    ...shown,
    expression: hidden ? null : card.expression,
    sentence: hidden ? masked : card.sentence,
    sentenceZh: null,
  }
}

const clamp = (text: string) => text.trim().slice(0, MAX_PAGE_FIELD)

export interface HiddenAnswer {
  lemmaKey: string
  sentence: string
  names: string[]
}

export const answerNames = (answer: HiddenAnswer) => [answer.lemmaKey, ...answer.names]

export interface UnansweredItem {
  lemmaKey: string
  names: string[]
}

export const unansweredOf = (
  plan: {
    items: readonly { card: Pick<PlanCard, "lemmaKey" | "lemmaDisplay" | "forms">; graded: unknown; missing: boolean }[]
  } | null,
  answeredToday: ReadonlySet<string>,
): UnansweredItem[] => {
  const byLemma = new Map<string, Set<string>>()
  for (const { card, graded, missing } of plan?.items ?? []) {
    if (graded || missing || answeredToday.has(card.lemmaKey)) continue
    const names = byLemma.get(card.lemmaKey) ?? new Set<string>()
    for (const name of [card.lemmaDisplay, ...card.forms]) names.add(name)
    byLemma.set(card.lemmaKey, names)
  }
  return [...byLemma].map(([lemmaKey, names]) => ({ lemmaKey, names: [...names] }))
}

export const hiddenAnswersOf = (page: PageRequest | null, unanswered: readonly UnansweredItem[]): HiddenAnswer[] => {
  if (page?.kind !== "review") return []
  const { card } = page
  const namesOf = (lemmaKey: string) => unanswered.find(item => item.lemmaKey === lemmaKey)?.names ?? []
  const onScreen =
    card && !card.answered
      ? [
          {
            lemmaKey: card.lemmaKey,
            sentence: card.sentence,
            names: [...new Set([...(card.expression === null ? [] : [card.expression]), ...namesOf(card.lemmaKey)])],
          },
        ]
      : []
  const later = unanswered
    .filter(item => item.lemmaKey !== card?.lemmaKey)
    .map(item => ({ lemmaKey: item.lemmaKey, sentence: "", names: item.names }))
  return [...onScreen, ...later]
}

export const mentionsAnswer = (hidden: readonly HiddenAnswer[], text: string) =>
  hidden.some(answer => mentionsForm(text, answerNames(answer)))

export const withoutAnswers = <T extends { role: string; text: string }>(
  history: readonly T[],
  hidden: readonly HiddenAnswer[],
) => history.filter(message => message.role !== "mentor" || !mentionsAnswer(hidden, message.text))

export const revealsAnswer = (hidden: Pick<HiddenAnswer, "sentence">, names: readonly string[], text: string) => {
  if (mentionsForm(text, names)) return true
  const haystack = foldText(text)
  const [before, ...rest] = foldText(hidden.sentence).split("____")
  if (rest.length === 0) return false
  const after = rest.at(-1)!
  const at = haystack.indexOf(before)
  return (before + after).length >= 12 && at !== -1 && haystack.indexOf(after, at + before.length) !== -1
}

export const reviewAnswer = (input: {
  answer: string
  grade: string
  grading: { comment_zh: string; issues: { where: string; why_zh: string }[]; better_zh: string } | null
}): ReviewAnswer => ({
  answer: clamp(input.answer),
  grade: input.grade,
  grading: input.grading
    ? {
        comment: clamp(input.grading.comment_zh),
        issues: input.grading.issues
          .slice(0, MAX_GRADING_ISSUES)
          .map(issue => ({ where: clamp(issue.where), why: clamp(issue.why_zh) })),
        better: clamp(input.grading.better_zh),
      }
    : null,
})

export const reviewCard = (input: {
  attemptId: string
  lemmaKey: string
  senseNo: number
  day: string
  type: ReviewCard["type"]
  expression: string
  sentence: string
  sentenceZh: string | null | undefined
  masked: string | null
  answered: ReviewAnswer | null
}): ReviewCard => ({
  attemptId: input.attemptId,
  lemmaKey: input.lemmaKey,
  senseNo: input.senseNo,
  day: input.day,
  type: input.type,
  expression: clamp(input.expression),
  sentence: clamp(input.sentence),
  sentenceZh: input.sentenceZh?.trim() ? clamp(input.sentenceZh) : null,
  masked: input.masked === null ? null : clamp(input.masked),
  revealed: false,
  answered: input.answered,
})

export type ListRequest =
  | { kind: "episodes"; show: Show; list: ListView }
  | { kind: "channels"; list: ListView }
  | { kind: "channel"; channelSlug: string; list: ListView }
  | { kind: "notes"; list: ListView }
  | { kind: "episode-notes"; slug: string; list: ListView }

export type PageRequest =
  | ({ kind: "episode" } & EpisodeSpot)
  | { kind: "records"; target: RecordsTarget }
  | { kind: "review"; card: ReviewOnScreen | null; today?: ReviewToday }
  | { kind: PlainPage }
  | ListRequest

interface PageState {
  episode: EpisodeSpot | null
  view?: EpisodeSpot | null
  review: ReviewCard | null
  reviewToday?: ReviewToday | null
}

const isShow = (value: unknown): value is Show => SHOWS.some(show => show === value)

const listRequest = (
  route: { kind: ListRequest["kind"]; channelSlug?: string; slug?: string },
  reading: ListReading | null,
): PageRequest => {
  const { kind } = route
  if (!reading || reading.name !== kind) return { kind }
  switch (kind) {
    case "episodes":
      return isShow(reading.show) ? { kind, show: reading.show, list: reading.view } : { kind }
    case "channel":
      return reading.channelSlug !== null && reading.channelSlug === route.channelSlug
        ? { kind, channelSlug: reading.channelSlug, list: reading.view }
        : { kind }
    case "episode-notes":
      return reading.episodeSlug !== null && reading.episodeSlug === route.slug
        ? { kind, slug: reading.episodeSlug, list: reading.view }
        : { kind }
    default:
      return { kind, list: reading.view }
  }
}

const spotOn = (slug: string, state: Pick<PageState, "episode" | "view">) =>
  [state.view, state.episode].find(candidate => candidate?.slug === slug) ?? null

export const leftSince = (asked: PageRequest | null, state: Pick<PageState, "episode" | "view">): number | null => {
  if (asked?.kind !== "episode" || !asked.seen) return null
  const seen = spotOn(asked.slug, state)?.seen
  if (!seen) return null
  return seen.to < asked.seen.from || seen.from > asked.seen.to ? asked.seen.at : null
}

export const hasLeftList = (asked: { place: Place; visit: number } | null, visit: number) =>
  asked !== null && (asked.place.kind === "channels" || asked.place.kind === "notes") && asked.visit !== visit

export const pageRequestFor = (
  pathname: string,
  state: PageState,
  reading: ListReading | null = null,
): PageRequest | null => {
  const route = routeOf(pathname)
  if (!route) return null
  switch (route.kind) {
    case "episode": {
      const spot = spotOn(route.slug, state)
      return spot ? { kind: "episode", ...spot } : null
    }
    case "review":
      return {
        kind: "review",
        card: state.review && reviewOnScreen(state.review),
        ...(state.reviewToday ? { today: state.reviewToday } : {}),
      }
    case "records":
      return { kind: "records", target: route.target }
    case "home":
      return route
    default:
      return listRequest(route, reading)
  }
}

export const pageToSend = (
  captured: { scope: string; page: PageRequest | null } | null,
  scope: string,
  pathname: string,
  state: PageState,
  reading: ListReading | null = null,
): PageRequest | null =>
  captured &&
  captured.scope === scope &&
  captured.page &&
  captured.page.kind !== "review" &&
  !isListName(captured.page.kind)
    ? captured.page
    : pageRequestFor(pathname, state, reading)

const sameTarget = (a: RecordsTarget, b: RecordsTarget) =>
  a.kind === "day" ? b.kind === "day" && a.day === b.day : b.kind === "week" && a.start === b.start

export const pageFits = (place: Place, page: PageRequest | null): PageRequest | null => {
  if (!page) return null
  switch (page.kind) {
    case "episode":
      return place.kind === "episode" && place.slug === page.slug ? page : null
    case "review":
      if (place.kind !== "review" || (page.today && page.today.day !== place.day)) return null
      if (!page.card || !place.card) return page.card || place.card ? null : page
      return scopeOf(place) === scopeOf({ kind: "review", day: place.day, card: page.card }) ? page : null
    case "records":
      return place.kind === "records" && sameTarget(place.target, page.target) ? page : null
    case "channel":
      return place.kind === "channels" ? page : null
    case "episode-notes":
      return place.kind === "notes" ? page : null
    default:
      return place.kind === page.kind ? page : null
  }
}

const field = (value: unknown, { empty = false } = {}) => {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed.length > MAX_PAGE_FIELD || (!empty && trimmed === "")) return null
  return trimmed
}

const parseGrading = (value: unknown): GradingNote | null | undefined => {
  if (value === null) return null
  if (!isRecord(value) || !Array.isArray(value.issues) || value.issues.length > MAX_GRADING_ISSUES) return undefined
  const comment = field(value.comment, { empty: true })
  const better = field(value.better, { empty: true })
  const issues = value.issues.map(issue =>
    isRecord(issue) ? { where: field(issue.where, { empty: true }), why: field(issue.why, { empty: true }) } : null,
  )
  if (comment === null || better === null || issues.some(issue => !issue || issue.where === null || issue.why === null))
    return undefined
  return { comment, better, issues: issues as GradingNote["issues"] }
}

const parseAnswer = (value: unknown): ReviewAnswer | null | undefined => {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) return undefined
  const answer = field(value.answer, { empty: true })
  const grade = field(value.grade)
  const grading = parseGrading(value.grading ?? null)
  if (answer === null || !grade || grading === undefined) return undefined
  return { answer, grade, grading }
}

const parseCard = (value: unknown): ReviewOnScreen | null | undefined => {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) return undefined
  const ref = parseCardRef(value)
  const attemptId = field(value.attemptId)
  const expression = value.expression === null ? null : field(value.expression)
  const sentence = field(value.sentence)
  const sentenceZh = value.sentenceZh === null ? null : field(value.sentenceZh)
  const answered = parseAnswer(value.answered)
  const type = value.type === "translate" || value.type === "cloze" ? value.type : null
  if (!ref || !attemptId || !sentence || !type || answered === undefined) return undefined
  if (expression === null && value.expression !== null) return undefined
  if (sentenceZh === null && value.sentenceZh !== null) return undefined
  return { ...ref, attemptId, type, expression, sentence, sentenceZh, answered }
}

const count = (value: unknown, min: number) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= MAX_REVIEW_COUNT

const parseToday = (value: unknown): ReviewToday | null | undefined => {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return undefined
  const { day, status, onScreen, total, answered, unsaved, failed } = value
  if (!isDayKey(day) || !REVIEW_STATUSES.some(known => known === status)) return undefined
  if (!(total === null || count(total, 0)) || !(onScreen === null || count(onScreen, 1))) return undefined
  if (onScreen !== null && (total === null || (onScreen as number) > (total as number))) return undefined
  if (status === "finished" ? onScreen !== null || total !== null || !count(answered, 1) : answered !== null)
    return undefined
  if (!count(unsaved, 0) || !count(failed, 0)) return undefined
  return {
    day,
    status: status as ReviewStatus,
    onScreen: onScreen as number | null,
    total: total as number | null,
    answered: answered as number | null,
    unsaved: unsaved as number,
    failed: failed as number,
  }
}

const parseTarget = (value: unknown): RecordsTarget | null => {
  const place = parsePlace({ kind: "records", target: value })
  return place?.kind === "records" ? place.target : null
}

const parseListView = (value: unknown, key: RegExp): ListView | null => {
  if (!isRecord(value) || !Array.isArray(value.keys) || value.keys.length > MAX_LIST_KEYS) return null
  const { state, keys, from, total } = value
  if (state !== "shown" && state !== "loading") return null
  if (!keys.every((item): item is string => typeof item === "string" && key.test(item))) return null
  if (new Set(keys).size !== keys.length || (state === "loading" && keys.length > 0)) return null
  if (!Number.isInteger(from) || !Number.isInteger(total)) return null
  if ((from as number) < 0 || (total as number) > MAX_LIST_TOTAL || (from as number) + keys.length > (total as number))
    return null
  return { state, keys, from: from as number, total: total as number }
}

const parseListRequest = (kind: ListRequest["kind"], value: Record<string, unknown>): PageRequest => {
  const list = parseListView(value.list, kind === "episode-notes" ? NOTE_ID : SLUG)
  if (!list) return { kind }
  switch (kind) {
    case "episodes":
      return isShow(value.show) ? { kind, show: value.show, list } : { kind }
    case "channel":
      return typeof value.channelSlug === "string" && SLUG.test(value.channelSlug)
        ? { kind, channelSlug: value.channelSlug, list }
        : { kind }
    case "episode-notes":
      return typeof value.slug === "string" && SLUG.test(value.slug) ? { kind, slug: value.slug, list } : { kind }
    default:
      return { kind, list }
  }
}

export const parsePageRequest = (value: unknown): PageRequest | null => {
  if (!isRecord(value)) return null
  const kind = value.kind
  if (isListName(kind)) return parseListRequest(kind, value)
  if (PLAIN_PAGES.some(plain => plain === kind)) return { kind: kind as PlainPage }
  if (kind === "records") {
    const target = parseTarget(value.target)
    return target ? { kind, target } : null
  }
  if (kind === "review") {
    const card = parseCard(value.card)
    const today = parseToday(value.today)
    if (card === undefined || today === undefined) return null
    return today ? { kind, card, today } : { kind, card }
  }
  if (kind === "episode") {
    const slug = typeof value.slug === "string" && SLUG.test(value.slug) ? value.slug : null
    const text =
      typeof value.text === "string" && value.text.trim() !== "" && value.text.length <= MAX_PAGE_FIELD
        ? value.text
        : null
    const occurrence = value.occurrence
    if (
      !slug ||
      !text ||
      !Number.isInteger(occurrence) ||
      (occurrence as number) < 0 ||
      (occurrence as number) > 10_000
    )
      return null
    const count = value.count
    const shown =
      Number.isInteger(count) && (count as number) >= 1 ? { count: Math.min(count as number, MAX_VISIBLE_LINES) } : {}
    return { kind, slug, text, occurrence: occurrence as number, ...shown }
  }
  return null
}

export interface FromPractice {
  item: string
  question: string | null
}

export const parseFromPractice = (value: unknown): FromPractice | null => {
  if (!isRecord(value)) return null
  const item = field(value.item)
  const question = value.question === null || value.question === undefined ? null : field(value.question)
  if (!item || (question === null && value.question !== null && value.question !== undefined)) return null
  return { item, question }
}

export interface WindowLine {
  text: string
  zh: string | null
  current: boolean
}

export const spotAt = (slug: string, lines: readonly CaptionLine[], index: number): EpisodeSpot | null => {
  for (let at = Math.min(index, lines.length - 1); at >= 0; at--) {
    const { text, startTime } = lines[at]
    if (text?.trim()) {
      const seen = { from: at - LINES_BEFORE, to: at + LINES_AFTER, at: transToSeconds(startTime) }
      return { slug, text, occurrence: occurrenceAt(lines, at), seen }
    }
  }
  return null
}

export const viewSpot = (
  slug: string,
  lines: readonly CaptionLine[],
  first: number,
  last: number,
): EpisodeSpot | null => {
  let start = first
  while (start <= last && !lines[start]?.text?.trim()) start++
  if (start > last) return null
  const text = lines[start].text!
  let count = 0
  let to = start
  for (let at = start; at <= last && count < MAX_VISIBLE_LINES; at++) {
    if (!lines[at].text) continue
    count++
    to = at
  }
  const seen = { from: start, to, at: transToSeconds(lines[start].startTime) }
  return { slug, text, occurrence: occurrenceAt(lines, start), count, seen }
}

export const episodeWindow = (
  lines: readonly string[] | null,
  spot: { text: string; occurrence: number; count?: number },
  translationOf: (text: string) => string | null,
): WindowLine[] | null => {
  if (!lines) return null
  let seen = -1
  const index = lines.findIndex(line => line === spot.text && ++seen === spot.occurrence)
  if (index === -1) return null
  if (spot.count) {
    return lines.slice(index, index + spot.count).map(text => ({ text, zh: translationOf(text), current: false }))
  }
  const start = Math.max(0, index - LINES_BEFORE)
  return lines
    .slice(start, index + 1 + LINES_AFTER)
    .map((text, at) => ({ text, zh: translationOf(text), current: start + at === index }))
}

export interface PeriodMark {
  saved: boolean
  missed: string[]
  right: string[]
}

export const periodLemmas = (input: {
  reviewed: readonly { lemmaKey: string; expression: string; senseZh: string | null; right: boolean }[]
  saved: readonly (string | null)[]
}): Map<string, PeriodMark> => {
  const period = new Map<string, PeriodMark>()
  const at = (key: string) => {
    const mark = period.get(key) ?? { saved: false, missed: [], right: [] }
    period.set(key, mark)
    return mark
  }
  for (const row of input.reviewed) at(row.lemmaKey)[row.right ? "right" : "missed"].push(row.senseZh ?? row.expression)
  for (const key of input.saved) if (key) at(key).saved = true
  return period
}

export const periodRow =
  (lemmas: ReadonlySet<string> | null) =>
  (row: { kind?: unknown; lemma_key?: unknown }): boolean => {
    if (!lemmas || row.kind === "goal" || row.kind === "habit") return true
    return typeof row.lemma_key === "string" && lemmas.has(row.lemma_key)
  }

export interface ConfusableGroup {
  expressions: { expression: string; this_period?: string }[]
  notes: string[]
}

const markText = (mark: PeriodMark) =>
  [
    ...(mark.saved ? ["saved"] : []),
    ...(mark.missed.length ? [`missed on first try: ${mark.missed.join(", ")}`] : []),
    ...(mark.right.length ? [`right on first try: ${mark.right.join(", ")}`] : []),
  ].join("; ")

const rankOf = (lemmas: Iterable<string>, period: ReadonlyMap<string, PeriodMark>) => {
  const marks = [...lemmas].flatMap(lemma => period.get(lemma) ?? [])
  if (marks.some(mark => mark.missed.length > 0)) return 0
  if (marks.some(mark => mark.right.length > 0)) return 1
  return marks.length > 0 ? 2 : null
}

export const periodGroups = (
  links: readonly Pick<ExpressionLink, "a" | "b" | "relation" | "noteForA" | "noteForB">[],
  saved: ReadonlyMap<string, string>,
  period: ReadonlyMap<string, PeriodMark>,
): ConfusableGroup[] => {
  const pairs = links.filter(link => link.relation === "confusable" && saved.has(link.a) && saved.has(link.b))
  const parent = new Map<string, string>()
  const root = (key: string): string => {
    const up = parent.get(key) ?? key
    if (up === key) return key
    const top = root(up)
    parent.set(key, top)
    return top
  }
  for (const pair of pairs) {
    const [a, b] = [root(pair.a), root(pair.b)]
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b)
  }
  const groups = new Map<string, { lemmas: Set<string>; notes: string[] }>()
  for (const pair of pairs) {
    const key = root(pair.a)
    const group = groups.get(key) ?? { lemmas: new Set(), notes: [] }
    group.lemmas.add(pair.a).add(pair.b)
    if (pair.noteForA) group.notes.push(`${saved.get(pair.a)} vs ${saved.get(pair.b)}: ${pair.noteForA}`)
    if (pair.noteForB) group.notes.push(`${saved.get(pair.b)} vs ${saved.get(pair.a)}: ${pair.noteForB}`)
    groups.set(key, group)
  }
  return [...groups.entries()]
    .flatMap(([key, group]) => {
      const rank = rankOf(group.lemmas, period)
      return rank === null ? [] : [{ key, rank, group }]
    })
    .sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key))
    .map(({ group }) => ({
      expressions: [...group.lemmas].sort().map(lemma => {
        const mark = period.get(lemma)
        return mark ? { expression: saved.get(lemma)!, this_period: markText(mark) } : { expression: saved.get(lemma)! }
      }),
      notes: group.notes,
    }))
}

export type PageContent =
  | { kind: "episode"; episode: string; lines: WindowLine[]; scrolled?: boolean }
  | { kind: "records"; records: RecordsPage }
  | { kind: "review"; card: ReviewOnScreen | null; today?: ReviewToday }
  | { kind: PlainPage; list?: ListPage }

const PLAIN_SUMMARY: Record<PlainPage, string> = {
  home: "Home page",
  episodes: "Episodes page",
  channels: "Channels page",
  channel: "A channel page",
  notes: "Notes page",
  "episode-notes": "An episode's notes page",
}

const REVIEW_SUMMARY: Record<ReviewStatus, string> = {
  loading: "Review page, today’s review not loaded yet",
  preparing: "Review page, today’s review still being prepared",
  none_due: "Review page, nothing due today",
  not_started: "Review page, today’s review not started",
  in_progress: "Review page, today’s review in progress",
  finished: "Review page, today’s review finished",
}

const recordsPeriod = (records: RecordsPage) =>
  "day" in records.period ? records.period.day : `the week of ${records.period.week_from}`

export const pageSummary = (content: PageContent) => {
  switch (content.kind) {
    case "episode": {
      if (!content.scrolled) {
        return `Episode “${content.episode}”, at “${content.lines.find(line => line.current)?.text ?? ""}”`
      }
      const first = content.lines[0]?.text ?? ""
      const last = content.lines.length > 1 ? content.lines.at(-1)!.text : null
      return `Episode “${content.episode}”, reading “${first}”${last === null ? "" : ` to “${last}”`}`
    }
    case "records":
      return `Records for ${recordsPeriod(content.records)}`
    case "review":
      if (!content.card) return content.today ? REVIEW_SUMMARY[content.today.status] : "Review page"
      return content.card.answered ? "Review, a question they answered" : "Review, a question not answered yet"
    default:
      return content.list?.summary ?? PLAIN_SUMMARY[content.kind]
  }
}

const questionType = (card: ReviewOnScreen) => {
  if (card.type === "cloze") return "fill in the blanks"
  return card.expression === null
    ? promptText("say in {{language}} what the hidden part means here")
    : promptText("say in {{language}} what the marked expression means here")
}

const reviewData = (card: ReviewOnScreen | null) => {
  if (!card) return { where: "Review page. No question is on screen." }
  const question = {
    type: questionType(card),
    ...(card.expression === null ? {} : { expression: card.expression }),
    sentence: card.sentence,
    ...(card.sentenceZh === null ? {} : { sentence_zh: card.sentenceZh }),
  }
  if (!card.answered) {
    return {
      where:
        "Review page. The question on screen, not answered yet, exactly as they see it: ____ marks what is hidden from them, and the answer is not given to you.",
      question,
    }
  }
  return {
    where: "Review page. The question on screen, which they have answered:",
    question: {
      ...question,
      their_answer: card.answered.answer,
      grade: card.answered.grade,
      mentor_grading: card.answered.grading,
    },
  }
}

const pageData = (content: PageContent) => {
  switch (content.kind) {
    case "episode":
      return {
        where: content.scrolled
          ? "Episode page. The learner scrolled away from where the episode is playing and is reading these lines on the screen."
          : "Episode page. The learner is listening; the line marked current is the one they are at.",
        episode: content.episode,
        lines: content.lines.map(line => ({ en: line.text, zh: line.zh, ...(line.current ? { current: true } : {}) })),
      }
    case "records":
      return {
        where:
          "Records page, open on one day or one week. Everything its Summary, Saved and Reviewed tabs show for that period, whichever tab is open. easy_to_mix_up holds only the groups of saved expressions that include one saved or reviewed in this period: the members from this period carry this_period (saved, and each meaning's first answer), the others are there to compare with. Empty means nothing from this period has a mix-up; never fill it from other days.",
        ...content.records,
      }
    case "review":
      return reviewData(content.card)
    default:
      return content.list ? { where: content.list.where, ...content.list.data } : { where: PLAIN_SUMMARY[content.kind] }
  }
}

export const pageBlock = (content: PageContent | null) =>
  content ? `<page>\n${JSON.stringify(pageData(content)).replaceAll("<", "\\u003c")}\n</page>` : "<page></page>"

export const QUICK_QUESTIONS = {
  episode: "What are they talking about right now?",
  records: "Which of these get mixed up?",
  whyFix: "Why is the fix better?",
  another: "Give me another example",
} as const

export const pageQuestions = (input: {
  pathname: string
  episodeSlug: string | null
  hasConfusable: boolean
  review: { graded: boolean } | null
}): string[] => {
  const route = routeOf(input.pathname)
  if (!route) return []
  if (route.kind === "episode") return input.episodeSlug === route.slug ? [QUICK_QUESTIONS.episode] : []
  if (route.kind === "records") {
    return (route.tab === "saved" || route.tab === "reviewed") && input.hasConfusable ? [QUICK_QUESTIONS.records] : []
  }
  if (route.kind === "review" && input.review) {
    return input.review.graded ? [QUICK_QUESTIONS.whyFix, QUICK_QUESTIONS.another] : [QUICK_QUESTIONS.another]
  }
  return []
}

export const cleanFollowUps = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const kept = value.flatMap(item => {
    if (typeof item !== "string") return []
    const trimmed = item.trim()
    return trimmed === "" || trimmed.length > MAX_FOLLOW_UP_LENGTH ? [] : [trimmed]
  })
  return [...new Set(kept)].slice(0, MAX_FOLLOW_UPS)
}

export interface FollowUps {
  scope: string
  openedAt: number
  answered: boolean
  questions: string[]
}

export const lastRow = (input: {
  view: "main" | "practice"
  hidden: boolean
  pending: boolean
  scope: string
  openedAt: number
  answered: boolean
  followUps: FollowUps | null
  pageQuestions: string[]
}): string[] => {
  if (input.view !== "main" || input.hidden || input.pending) return []
  const followUps = input.followUps
  if (
    followUps &&
    followUps.scope === input.scope &&
    followUps.openedAt === input.openedAt &&
    followUps.answered === input.answered
  ) {
    return followUps.questions
  }
  return input.pageQuestions
}
