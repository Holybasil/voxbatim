import type { ExerciseKind, ReviewSource } from "../../shared/review.ts"
import { READ_ONLY, type Sql, iso } from "./db"
import { FSRS_PARAMS_VERSION, type ReviewGrade, type ScheduledCard, type SchedulerCard, reviveCard } from "./fsrs-card"
import { STALE_PENDING_SECONDS } from "./mentor-db"
import { REVIEW_PROMPT_VERSION } from "./mentor-prompts"
import { FUSE_CALLS_PER_DAY, utcDay } from "./model-fuse"
import { type Grading, type SentenceRef, type Summary, isGrading, storedSummary } from "./review-grade"
import {
  type CardAttempt,
  type DayAnswer,
  type DayAttempt,
  type DayDetail,
  daySummaryOf,
  describeDay,
  mergeDays,
} from "./review-history"
import type { GradedAttempt, ReviewPlan } from "./review-plan"
import { remainingPlan, storedPlanOf } from "./review-remaining"
import type { CardOutcome } from "./review-session"
import type { GradeBy } from "./review-types"
import { isSetUp } from "./set-up"

const SUMMARY_BEHIND = (note: string) =>
  `exists (select 1 from review_attempts b where b.user_id = ${note}.user_id and b.session_id = ${note}.period
     and b.applied_at > ${note}.updated_at)`

const date = (value: unknown) => (value instanceof Date ? value : new Date(String(value)))
const textOrNull = (value: unknown) => (value === null || value === undefined ? null : String(value))

const toUnitRow = (row: Record<string, unknown>) => ({
  id: String(row.id),
  slug: String(row.slug),
  sentenceText: String(row.sentence_text),
  selectedText: textOrNull(row.selected_text),
  sentenceZh: textOrNull(row.sentence_zh),
  lemmaDisplay: textOrNull(row.lemma_display),
  senseZh: textOrNull(row.sense_zh),
  searchPatterns: Array.isArray(row.search_patterns) ? row.search_patterns.map(String) : [],
  contentUpdatedAt: iso(row.content_updated_at),
  createdAt: iso(row.created_at),
})

const toGraded = (row: Record<string, unknown>): GradedAttempt[] => {
  const mentorGrade = Number(row.mentor_grade)
  if (mentorGrade !== 1 && mentorGrade !== 2 && mentorGrade !== 3) return []
  return [
    {
      id: String(row.id),
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      source: row.source as ReviewSource,
      slug: textOrNull(row.slug),
      sentenceText: String(row.sentence_text),
      span: textOrNull(row.span),
      unitId: textOrNull(row.unit_id),
      answer: String(row.answer ?? ""),
      feedback: row.feedback,
      mentorGrade,
      textShown: Boolean(row.text_shown),
      replays: Number(row.replays),
      referenceZh: textOrNull(row.reference_zh),
    },
  ]
}

const ANSWERED_TODAY = "from review_attempts where user_id = $1 and session_id = $2 and applied_at is not null"

export const readAnsweredLemmas = async (sql: Sql, userId: string, sessionId: string) => {
  const rows = await sql.query(`select distinct lemma_key ${ANSWERED_TODAY}`, [userId, sessionId])
  return new Set(rows.map(row => String(row.lemma_key)))
}

export const readToday = async (
  sql: Sql,
  userId: string,
  day: { sessionId: string; dayStart: Date; dayEnd: Date },
): Promise<ReviewPlan | null> => {
  const [plans, cards, units, answered, newToday, graded, fuse] = await sql.transaction(
    [
      sql.query(
        `select body from mentor_notes
         where user_id = $1 and kind = 'daily_plan' and period = $2 and status = 'done'`,
        [userId, day.sessionId],
      ),
      sql.query("select lemma_key, sense_no, due, state, suspended, row_version from review_cards where user_id = $1", [
        userId,
      ]),
      sql.query(
        `select id, lemma_key, sense_no from units
         where user_id = $1 and deleted_at is null and kind = 'selection' and lemma_key is not null`,
        [userId],
      ),
      sql.query(`select lemma_key, sense_no ${ANSWERED_TODAY}`, [userId, day.sessionId]),
      sql.query(
        "select count(*)::int as n from review_cards where user_id = $1 and created_at >= $2 and created_at < $3",
        [userId, day.dayStart, day.dayEnd],
      ),
      sql.query(
        `select id, lemma_key, sense_no, source, slug, sentence_text, span, unit_id, answer, feedback,
           mentor_grade, text_shown, replays, reference_zh
         from review_attempts
         where user_id = $1 and session_id = $2 and kind = 'translate' and grade_status = 'done'
           and applied_at is null
         order by created_at asc`,
        [userId, day.sessionId],
      ),
      sql.query("select count from model_calls where user_id = $1 and day = $2::date", [userId, utcDay(Date.now())]),
    ],
    READ_ONLY,
  )

  const plan = storedPlanOf(plans[0]?.body, day)
  if (!plan) return null
  return remainingPlan(plan, {
    dayEnd: day.dayEnd,
    cards: cards.map(row => ({
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      due: date(row.due),
      state: Number(row.state),
      suspended: Boolean(row.suspended),
      rowVersion: Number(row.row_version),
    })),
    units: units.map(row => ({ id: String(row.id), lemmaKey: String(row.lemma_key), senseNo: Number(row.sense_no) })),
    answered: answered.map(row => ({ lemmaKey: String(row.lemma_key), senseNo: Number(row.sense_no) })),
    graded: graded.flatMap(toGraded),
    doneToday: answered.length,
    newToday: Number(newToday[0]?.n ?? 0),
    fuseTripped: Number(fuse[0]?.count ?? 0) >= FUSE_CALLS_PER_DAY || !isSetUp("mentor"),
  })
}

export interface AttemptRow {
  id: string
  sessionId: string
  source: ReviewSource
  slug: string | null
  sentenceText: string
  span: string | null
  unitId: string | null
  lemmaKey: string
  senseNo: number
  kind: ExerciseKind
  answer: string | null
  textShown: boolean
  gradeStatus: "pending" | "done" | "failed" | null
  mentorGrade: number | null
  feedback: unknown
  referenceZh: string | null
  applied: boolean
}

const ATTEMPT_COLUMNS = `id, session_id, source, slug, sentence_text, span, unit_id, lemma_key, sense_no, kind, answer,
  text_shown, grade_status, mentor_grade, feedback, reference_zh, applied_at`

const toAttempt = (row: Record<string, unknown>): AttemptRow => ({
  id: String(row.id),
  sessionId: String(row.session_id),
  source: row.source as ReviewSource,
  slug: textOrNull(row.slug),
  sentenceText: String(row.sentence_text),
  span: textOrNull(row.span),
  unitId: textOrNull(row.unit_id),
  lemmaKey: String(row.lemma_key),
  senseNo: Number(row.sense_no),
  kind: row.kind as ExerciseKind,
  answer: textOrNull(row.answer),
  textShown: Boolean(row.text_shown),
  gradeStatus: textOrNull(row.grade_status) as AttemptRow["gradeStatus"],
  mentorGrade: row.mentor_grade === null || row.mentor_grade === undefined ? null : Number(row.mentor_grade),
  feedback: row.feedback,
  referenceZh: textOrNull(row.reference_zh),
  applied: row.applied_at !== null && row.applied_at !== undefined,
})

export const readAttempt = async (sql: Sql, userId: string, id: string) => {
  const rows = await sql.query(`select ${ATTEMPT_COLUMNS} from review_attempts where user_id = $1 and id = $2`, [
    userId,
    id,
  ])
  return rows[0] ? toAttempt(rows[0]) : null
}

export const gradingOf = (attempt: AttemptRow): Grading | null =>
  attempt.gradeStatus === "done" && isGrading(attempt.feedback) ? attempt.feedback : null

export const claimGrade = async (
  sql: Sql,
  userId: string,
  input: SentenceRef & {
    attemptId: string
    sessionId: string
    lemmaKey: string
    senseNo: number
    answer: string
    textShown: boolean
    replays: number
    referenceZh: string | null
  },
) => {
  const rows = await sql.query(
    `insert into review_attempts (id, user_id, session_id, source, slug, sentence_text, span, unit_id, lemma_key,
       sense_no, kind, answer, text_shown, replays, grade_status, prompt_version, reference_zh)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'translate', $11, $12, $13, 'pending', $14, $15)
     on conflict (id) do update set
       grade_status = 'pending',
       answer = excluded.answer,
       text_shown = excluded.text_shown,
       replays = excluded.replays,
       prompt_version = excluded.prompt_version,
       updated_at = now()
     where review_attempts.user_id = excluded.user_id
       and review_attempts.applied_at is null
       and review_attempts.kind = 'translate'
       and review_attempts.sentence_text <> ''
       and (review_attempts.grade_status is null
         or review_attempts.grade_status = 'failed'
         or (review_attempts.grade_status = 'pending'
             and review_attempts.updated_at < now() - make_interval(secs => $16)))
     returning ${ATTEMPT_COLUMNS}`,
    [
      input.attemptId,
      userId,
      input.sessionId,
      input.source,
      input.slug,
      input.sentenceText,
      input.span,
      input.unitId,
      input.lemmaKey,
      input.senseNo,
      input.answer,
      input.textShown,
      input.replays,
      REVIEW_PROMPT_VERSION,
      input.referenceZh,
      STALE_PENDING_SECONDS,
    ],
  )
  return rows[0] ? toAttempt(rows[0]) : null
}

export const finishGrade = (sql: Sql, userId: string, id: string, grading: Grading) =>
  sql.query(
    `update review_attempts set grade_status = 'done', mentor_grade = $3, feedback = $4, updated_at = now()
     where user_id = $1 and id = $2 and grade_status = 'pending' and applied_at is null`,
    [userId, id, grading.rating, JSON.stringify(grading)],
  )

export const failGrade = (sql: Sql, userId: string, id: string) =>
  sql.query(
    `update review_attempts set grade_status = 'failed', updated_at = now()
     where user_id = $1 and id = $2 and grade_status = 'pending'`,
    [userId, id],
  )

export interface StoredCard {
  card: SchedulerCard | null
  rowVersion: number
  state: number
  due: Date
  suspended: boolean
}

export const readCard = async (sql: Sql, userId: string, lemmaKey: string, senseNo: number) => {
  const rows = await sql.query(
    `select card, row_version, state, due, suspended from review_cards
     where user_id = $1 and lemma_key = $2 and sense_no = $3`,
    [userId, lemmaKey, senseNo],
  )
  const row = rows[0]
  if (!row) return null
  return {
    card: reviveCard(row.card),
    rowVersion: Number(row.row_version),
    state: Number(row.state),
    due: date(row.due),
    suspended: Boolean(row.suspended),
  } satisfies StoredCard
}

export const insertClozeAttempt = (
  sql: Sql,
  userId: string,
  input: SentenceRef & {
    attemptId: string
    sessionId: string
    lemmaKey: string
    senseNo: number
    answer: string
    machineGrade: number
    feedback: unknown
    replays: number
  },
) =>
  sql.query(
    `insert into review_attempts (id, user_id, session_id, source, slug, sentence_text, span, unit_id, lemma_key,
       sense_no, kind, answer, replays, mentor_grade, feedback, prompt_version)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'cloze', $11, $12, $13, $14, $15)
     on conflict (id) do nothing`,
    [
      input.attemptId,
      userId,
      input.sessionId,
      input.source,
      input.slug,
      input.sentenceText,
      input.span,
      input.unitId,
      input.lemmaKey,
      input.senseNo,
      input.answer,
      input.replays,
      input.machineGrade,
      JSON.stringify(input.feedback),
      REVIEW_PROMPT_VERSION,
    ],
  )

const cardValues = (next: ScheduledCard) => [
  JSON.stringify(next.card),
  next.due,
  next.state,
  next.lapses,
  next.suspended,
  FSRS_PARAMS_VERSION,
]

const createCard = (sql: Sql, userId: string, card: { lemmaKey: string; senseNo: number }, next: ScheduledCard) =>
  sql.query(
    `insert into review_cards (user_id, lemma_key, sense_no, card, due, state, lapses, suspended,
       fsrs_params_version)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (user_id, lemma_key, sense_no) do nothing`,
    [userId, card.lemmaKey, card.senseNo, ...cardValues(next)],
  )

export const applyAnswer = async (
  sql: Sql,
  userId: string,
  input: {
    attemptId: string
    newCard: { lemmaKey: string; senseNo: number } | null
    rowVersion: number
    next: ScheduledCard
    grade: ReviewGrade
    gradeBy: GradeBy
    textShown: boolean
    replays: number
    intervalBefore: number
  },
): Promise<Omit<CardOutcome, "key"> | null> => {
  const apply = sql.query(
    `with card as (
       update review_cards c set
         card = $4, due = $5, state = $6, lapses = $7, suspended = c.suspended or $8,
         fsrs_params_version = $9, row_version = c.row_version + 1, updated_at = now()
       from review_attempts a
       where a.id = $1 and a.user_id = $2 and a.applied_at is null
         and c.user_id = a.user_id and c.lemma_key = a.lemma_key and c.sense_no = a.sense_no
         and c.row_version = $3
       returning c.row_version, c.state, c.due, c.suspended)
     update review_attempts set
       grade = $10, grade_by = $11, text_shown = $12, replays = $13,
       interval_before = $14, interval_after = $15, applied_at = now(), updated_at = now()
     where id = $1 and user_id = $2 and applied_at is null and exists (select 1 from card)
     returning (select row_version from card) as row_version, (select state from card) as state,
       (select due from card) as due, (select suspended from card) as suspended`,
    [
      input.attemptId,
      userId,
      input.rowVersion,
      ...cardValues(input.next),
      input.grade,
      input.gradeBy,
      input.textShown,
      input.replays,
      input.intervalBefore,
      input.next.card.scheduledDays,
    ],
  )
  const results = await sql.transaction(
    input.newCard ? [createCard(sql, userId, input.newCard, input.next), apply] : [apply],
  )
  const row = results[results.length - 1][0]
  if (!row) return null
  return {
    rowVersion: Number(row.row_version),
    state: Number(row.state),
    due: iso(row.due),
    suspended: Boolean(row.suspended),
  }
}

export const readCardUnits = async (sql: Sql, userId: string, lemmaKey: string, senseNo: number) => {
  const rows = await sql.query(
    `select id, slug, sentence_text, selected_text, sentence_zh, lemma_display, sense_zh, search_patterns,
       content_updated_at, created_at
     from units where user_id = $1 and lemma_key = $2 and sense_no = $3 and deleted_at is null
       and kind = 'selection' order by created_at asc`,
    [userId, lemmaKey, senseNo],
  )
  return rows.map(toUnitRow)
}

const SUMMARY_COLUMNS = `status, body, ${SUMMARY_BEHIND("mentor_notes")} as behind,
  updated_at < now() - make_interval(secs => ${STALE_PENDING_SECONDS}) as stale`

const SUMMARY_WHERE = "user_id = $1 and kind = 'session_summary' and period = $2"

const toSummaryRow = (row: Record<string, unknown> | undefined) =>
  row
    ? {
        status: String(row.status),
        body: storedSummary(row.body),
        behind: Boolean(row.behind),
        stale: Boolean(row.stale),
      }
    : null

export const readSummary = async (sql: Sql, userId: string, sessionId: string) => {
  const rows = await sql.query(`select ${SUMMARY_COLUMNS} from mentor_notes where ${SUMMARY_WHERE}`, [
    userId,
    sessionId,
  ])
  return toSummaryRow(rows[0])
}

const DAY_ATTEMPT_COLUMNS = `a.session_id, a.lemma_key, a.sense_no, a.grade, a.interval_before, a.interval_after,
  a.applied_at, u.lemma_display, u.sense_zh`

const ATTEMPT_UNIT = `left join lateral (
  select u.lemma_display, u.sense_zh from units u
  where u.user_id = a.user_id and u.lemma_key = a.lemma_key and u.sense_no = a.sense_no
    and u.lemma_display is not null and u.deleted_at is null
  order by u.created_at desc limit 1) u on true`

const toDayAttempt = (row: Record<string, unknown>): DayAttempt => ({
  lemmaKey: String(row.lemma_key),
  senseNo: Number(row.sense_no),
  expression: String(row.lemma_display ?? row.lemma_key),
  senseZh: typeof row.sense_zh === "string" && row.sense_zh.trim() !== "" ? row.sense_zh : null,
  grade: Number(row.grade),
  intervalBefore: Number(row.interval_before),
  intervalAfter: Number(row.interval_after),
  appliedAt: iso(row.applied_at),
})

const toCardAttempt = (row: Record<string, unknown>): CardAttempt => ({
  lemmaKey: String(row.lemma_key),
  senseNo: Number(row.sense_no),
  sessionId: String(row.session_id),
  appliedAt: row.applied_at === null || row.applied_at === undefined ? null : iso(row.applied_at),
})

export const readWeekReview = async (sql: Sql, userId: string, days: readonly string[]): Promise<DayDetail> => {
  const [attempts, history] = await sql.transaction(
    [
      sql.query(
        `select ${DAY_ATTEMPT_COLUMNS} from review_attempts a ${ATTEMPT_UNIT}
         where a.user_id = $1 and a.session_id = any($2::text[]) and a.applied_at is not null`,
        [userId, days],
      ),
      sql.query(
        `select h.lemma_key, h.sense_no, h.session_id, h.applied_at from review_attempts h
         where h.user_id = $1 and exists (
           select 1 from review_attempts d
           where d.user_id = h.user_id and d.session_id = any($2::text[]) and d.applied_at is not null
             and d.lemma_key = h.lemma_key and d.sense_no = h.sense_no)`,
        [userId, days],
      ),
    ],
    READ_ONLY,
  )
  const cards = history.map(toCardAttempt)
  return mergeDays(
    days[0] ?? "",
    days.map(day => describeDay(day, attempts.filter(row => String(row.session_id) === day).map(toDayAttempt), cards)),
  )
}

export const readDay = async (sql: Sql, userId: string, sessionId: string): Promise<DayAnswer> => {
  const [attempts, history, summary] = await sql.transaction(
    [
      sql.query(
        `select ${DAY_ATTEMPT_COLUMNS} from review_attempts a ${ATTEMPT_UNIT}
         where a.user_id = $1 and a.session_id = $2 and a.applied_at is not null`,
        [userId, sessionId],
      ),
      sql.query(
        `select h.lemma_key, h.sense_no, h.session_id, h.applied_at from review_attempts h
         where h.user_id = $1 and exists (
           select 1 from review_attempts d
           where d.user_id = h.user_id and d.session_id = $2 and d.applied_at is not null
             and d.lemma_key = h.lemma_key and d.sense_no = h.sense_no)`,
        [userId, sessionId],
      ),
      sql.query(`select ${SUMMARY_COLUMNS} from mentor_notes where ${SUMMARY_WHERE}`, [userId, sessionId]),
    ],
    READ_ONLY,
  )
  return {
    detail: describeDay(sessionId, attempts.map(toDayAttempt), history.map(toCardAttempt)),
    summary: daySummaryOf(toSummaryRow(summary[0])),
  }
}

export const claimSummary = async (sql: Sql, userId: string, sessionId: string) => {
  const rows = await sql.query(
    `insert into mentor_notes (id, user_id, kind, period, status, prompt_version)
     values ($1, $2, 'session_summary', $3, 'pending', $4)
     on conflict (user_id, kind, period) where kind = 'session_summary'
     do update set status = 'pending', prompt_version = excluded.prompt_version, updated_at = now()
     where mentor_notes.status = 'failed'
        or (mentor_notes.status = 'pending' and mentor_notes.updated_at < now() - make_interval(secs => $5))
        or (mentor_notes.status = 'done' and ${SUMMARY_BEHIND("mentor_notes")})
     returning id`,
    [crypto.randomUUID(), userId, sessionId, REVIEW_PROMPT_VERSION, STALE_PENDING_SECONDS],
  )
  return rows.length > 0
}

export const finishSummary = (sql: Sql, userId: string, sessionId: string, body: Summary) =>
  sql.query(
    `update mentor_notes set status = 'done', body = $3
     where user_id = $1 and kind = 'session_summary' and period = $2 and status = 'pending'`,
    [userId, sessionId, JSON.stringify(body)],
  )

export const failSummary = (sql: Sql, userId: string, sessionId: string) =>
  sql.query(
    `update mentor_notes
     set status = case when body is null then 'failed' else 'done' end,
       updated_at = case when body is null then now() else to_timestamp(0) end
     where user_id = $1 and kind = 'session_summary' and period = $2 and status = 'pending'`,
    [userId, sessionId],
  )

export const readSessionAttempts = async (sql: Sql, userId: string, sessionId: string) => {
  const rows = await sql.query(
    `select a.lemma_key, a.sense_no, a.source, a.kind, a.grade, a.feedback, c.suspended,
       (select u.lemma_display from units u
        where u.user_id = a.user_id and u.lemma_key = a.lemma_key and u.lemma_display is not null
          and u.deleted_at is null
        order by u.created_at desc limit 1) as lemma_display,
       (select u.sense_zh from units u
        where u.user_id = a.user_id and u.lemma_key = a.lemma_key and u.sense_no = a.sense_no and u.sense_zh is not null
          and u.deleted_at is null
        order by u.content_updated_at desc, u.created_at desc limit 1) as sense_zh
     from review_attempts a
     left join review_cards c on c.user_id = a.user_id and c.lemma_key = a.lemma_key and c.sense_no = a.sense_no
     where a.user_id = $1 and a.session_id = $2 and a.applied_at is not null
     order by a.applied_at asc`,
    [userId, sessionId],
  )
  const suspended = new Set<string>()
  const attempts = rows.map(row => {
    const feedback = row.feedback as { issues?: unknown } | null
    const expression = String(row.lemma_display ?? row.lemma_key)
    if (row.suspended) suspended.add(expression)
    return {
      expression,
      sense_zh: String(row.sense_zh ?? ""),
      source: String(row.source),
      exercise: String(row.kind),
      grade: Number(row.grade),
      notes: isGrading(feedback) ? feedback.issues.map(issue => issue.why_zh) : [],
    }
  })
  return { attempts, suspended: [...suspended] }
}

export const readOwnUnit = async (sql: Sql, userId: string, unitId: string) => {
  const rows = await sql.query(
    `select slug, sentence_text, selected_text, sentence_zh, lemma_key, sense_no from units
     where user_id = $1 and id = $2 and deleted_at is null and kind = 'selection'`,
    [userId, unitId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    slug: String(row.slug),
    sentenceText: String(row.sentence_text),
    selectedText: textOrNull(row.selected_text),
    sentenceZh: textOrNull(row.sentence_zh),
    lemmaKey: textOrNull(row.lemma_key),
    senseNo: Number(row.sense_no),
  }
}
