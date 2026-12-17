import latestNoteQueries from "../../shared/latest-notes.json"
import { lessonDone, shadowWordDone } from "../../shared/practise-progress.ts"
import { READ_ONLY, REVIEW_CARDS, type Sql, iso, toCards, toSenses } from "./db"
import { type PractiseLeft, type ShadowWord, liveTiers, parseOverviewBody, practiseRows } from "./mentor-overview"
import { parseLessonBody } from "./practice-flow"
import type { PractiseList, RecordsCalendar, RecordsDay, RecordsWeek, SavedRow } from "./records"
import { dayIsEmpty } from "./records"
import {
  type CalendarRows,
  briefListens,
  buildCalendar,
  countShadowed,
  dayEpisodes,
  latestNotes,
  learnedSeries,
  mondayOf,
  parseDayNote,
  parseWeek,
  weekDays,
} from "./records-build"
import { readDay, readWeekReview } from "./review-db"
import { LEARNED_AFTER_DAYS, type TierCounts } from "./review-history"
import { cardKey } from "./review-plan"
import { SHADOW_TAKE_COLUMNS, toShadowRows } from "./shadow-takes-db"

export interface Range {
  start: string
  end: string
}

const within = (column: string, range: Range | null) =>
  range
    ? `and ${column} >= ($3::date)::timestamp at time zone $2 and ${column} < ($4::date + 1)::timestamp at time zone $2`
    : ""

const CALENDAR_QUERIES = 8

const savedQuery = (sql: Sql, userId: string, timeZone: string, range: Range) =>
  sql.query(
    `select id, coalesce(lemma_display, selected_text, lemma_key, sentence_text) as expression, sense_zh, slug, lemma_key
     from units where user_id = $1 and deleted_at is null and kind = 'selection' ${within("created_at", range)}
     order by created_at`,
    [userId, timeZone, range.start, range.end],
  )

const toSavedRow = (row: Record<string, unknown>): SavedRow => ({
  id: String(row.id),
  expression: String(row.expression),
  senseZh: typeof row.sense_zh === "string" && row.sense_zh.trim() !== "" ? row.sense_zh : null,
  slug: String(row.slug),
  lemmaKey: typeof row.lemma_key === "string" && row.lemma_key !== "" ? row.lemma_key : null,
})

export const readSavedIn = async (sql: Sql, userId: string, timeZone: string, range: Range) =>
  (await savedQuery(sql, userId, timeZone, range)).map(toSavedRow)

const calendarQueries = (sql: Sql, userId: string, timeZone: string, range: Range | null) => {
  const params = range ? [userId, timeZone, range.start, range.end] : [userId, timeZone]
  const sessions = range ? "and session_id >= $3 and session_id <= $4" : ""
  return [
    sql.query(
      `select to_char(listened_at at time zone $2, 'YYYY-MM-DD') as day, slug, sum(seconds)::float8 as seconds,
         max(listened_at) as last
       from episode_listening where user_id = $1 ${within("listened_at", range)}
       group by 1, 2`,
      params,
    ),
    sql.query(
      `select to_char(finished_at at time zone $2, 'YYYY-MM-DD') as day, slug, finished_at as at
       from episode_completions where user_id = $1 ${within("finished_at", range)}`,
      params,
    ),
    sql.query(
      `select session_id as day, count(distinct (lemma_key, sense_no))::int as reviewed,
         count(distinct (lemma_key, sense_no)) filter (
           where interval_before >= 0 and interval_before <= ${LEARNED_AFTER_DAYS} and interval_after > ${LEARNED_AFTER_DAYS}
         )::int as learned
       from review_attempts where user_id = $1 and applied_at is not null and $2::text is not null ${sessions}
       group by session_id`,
      params,
    ),
    sql.query(
      `select to_char(created_at at time zone $2, 'YYYY-MM-DD') as day, count(*)::int as count
       from units where user_id = $1 and deleted_at is null and kind = 'selection' ${within("created_at", range)}
       group by 1`,
      params,
    ),
    sql.query(
      `select to_char(created_at at time zone $2, 'YYYY-MM-DD') as day, count(*)::int as count
       from sentence_analyses where user_id = $1 and status = 'done' ${within("created_at", range)}
       group by 1`,
      params,
    ),
    sql.query(
      `select to_char(created_at at time zone $2, 'YYYY-MM-DD') as day, count(*)::int as count
       from mentor_messages where user_id = $1 and role = 'user' ${within("created_at", range)}
       group by 1`,
      params,
    ),
    sql.query(
      `select to_char(answered_at at time zone $2, 'YYYY-MM-DD') as day, count(*)::int as count
       from mentor_practice_attempts where user_id = $1 ${within("answered_at", range)}
       group by 1`,
      params,
    ),
    sql.query(
      `select distinct to_char(created_at at time zone $2, 'YYYY-MM-DD') as day, slug, sentence_text
       from shadow_attempts where user_id = $1 ${within("created_at", range)}`,
      params,
    ),
  ]
}

type Row = Record<string, unknown>

const toCalendarRows = ([
  listening,
  completions,
  review,
  saved,
  explained,
  asked,
  practised,
  shadowed,
]: Row[][]): CalendarRows => ({
  listening: listening.map(row => ({
    day: String(row.day),
    slug: String(row.slug),
    seconds: Number(row.seconds),
    last: iso(row.last),
  })),
  completions: completions.map(row => ({ day: String(row.day), slug: String(row.slug), at: iso(row.at) })),
  review: review.map(row => ({ day: String(row.day), reviewed: Number(row.reviewed), learned: Number(row.learned) })),
  saved: saved.map(row => ({ day: String(row.day), count: Number(row.count) })),
  explained: explained.map(row => ({ day: String(row.day), count: Number(row.count) })),
  asked: asked.map(row => ({ day: String(row.day), count: Number(row.count) })),
  practised: practised.map(row => ({ day: String(row.day), count: Number(row.count) })),
  shadowed: shadowed.map(row => ({
    day: String(row.day),
    slug: String(row.slug),
    sentence: String(row.sentence_text),
  })),
})

const { latestDay: LATEST_DAY, latestWeek: LATEST_WEEK } = latestNoteQueries

const wordPattern = (word: string) => `\\m${word.replace(/[\\^$.|?*+()[\]{}-]/g, "\\$&")}\\M`

export const readPractiseDone = async (
  sql: Sql,
  userId: string,
  overview: { id: string; createdAt: string },
  shadow: readonly ShadowWord[],
) => {
  const words = shadow.map(entry => entry.word)
  const [lessons, takes = []] = await sql.transaction(
    [
      sql.query(
        `select l.profile_id, l.body,
           coalesce((select json_agg(distinct a.question_id) from mentor_practice_attempts a
             where a.user_id = l.user_id and a.lesson_id = l.id), '[]'::json) as answered
         from mentor_lessons l where l.user_id = $1 and l.overview_id = $2`,
        [userId, overview.id],
      ),
      ...(words.length > 0
        ? [
            sql.query(
              `select ${SHADOW_TAKE_COLUMNS}
               from shadow_attempts
               where user_id = $1 and created_at > $2 and sentence_text ~* any($3::text[])
               order by created_at`,
              [userId, overview.createdAt, words.map(wordPattern)],
            ),
          ]
        : []),
    ],
    READ_ONLY,
  )
  const rows = new Set(
    lessons.flatMap(row => {
      const body = parseLessonBody(row.body)
      const answered = new Set(Array.isArray(row.answered) ? row.answered.map(String) : [])
      return body &&
        lessonDone(
          body.questions.map(question => question.id),
          answered,
        )
        ? [String(row.profile_id)]
        : []
    }),
  )
  const shadowRows = toShadowRows(takes)
  return { rows, words: new Set(words.filter(word => shadowWordDone(word, shadowRows))) }
}

const CARDS = `select lemma_key, sense_no, suspended, (card->>'scheduledDays')::float8 as interval_days
  from review_cards where user_id = $1`

const NAMES = `select distinct on (lemma_key, sense_no) lemma_key, sense_no, coalesce(lemma_display, lemma_key) as display
  from units where user_id = $1 and deleted_at is null and kind = 'selection' and lemma_key is not null
  order by lemma_key, sense_no, created_at desc`

type Rows = Record<string, unknown>[]

const practiseList = async (
  sql: Sql,
  userId: string,
  overview: Rows[number],
  cards: Rows,
  units: Rows,
): Promise<(PractiseList & { body: NonNullable<ReturnType<typeof parseOverviewBody>> }) | null> => {
  const body = parseOverviewBody(overview.body)
  const week = parseWeek(overview.body)
  if (!body || !week) return null
  const done = await readPractiseDone(
    sql,
    userId,
    { id: String(overview.id), createdAt: iso(overview.created_at) },
    body.shadow,
  )
  const names = new Map(units.map(row => [cardKey(String(row.lemma_key), Number(row.sense_no)), String(row.display)]))
  return {
    body,
    overviewId: String(overview.id),
    period: String(overview.period),
    week: week.start,
    practise: practiseRows(body.practise, liveTiers(toCards(cards), toSenses(units)), names, done.rows),
    shadow: body.shadow.map(word => ({ ...word, done: done.words.has(word.word) })),
  }
}

const LATEST_OVERVIEW = `select id, period, created_at, body from mentor_notes
  where user_id = $1 and kind = 'mentor_overview' and status = 'done' and body->'week' is not null
  order by period desc limit 1`

export const readPractiseLeft = async (sql: Sql, userId: string): Promise<PractiseLeft | null> => {
  const [overviews, cards, units] = await sql.transaction(
    [sql.query(LATEST_OVERVIEW, [userId]), sql.query(CARDS, [userId]), sql.query(NAMES, [userId])],
    READ_ONLY,
  )
  const list = overviews[0] ? await practiseList(sql, userId, overviews[0], cards, units) : null
  if (!list) return null
  const left = list.practise.filter(row => !row.done).length + list.shadow.filter(word => !word.done).length
  return { start: list.week, left }
}

export const readLatestNotes = async (sql: Sql, userId: string) => {
  const [days, weeks] = await sql.transaction(
    [sql.query(LATEST_DAY, [userId]), sql.query(LATEST_WEEK, [userId])],
    READ_ONLY,
  )
  return latestNotes(days[0], weeks[0])
}

const SENSES = `select distinct lemma_key, sense_no from units
  where user_id = $1 and deleted_at is null and kind = 'selection' and lemma_key is not null`

export const readCalendar = async (
  sql: Sql,
  userId: string,
  timeZone: string,
  today: string,
): Promise<RecordsCalendar> => {
  const results = await sql.transaction(
    [
      ...calendarQueries(sql, userId, timeZone, null),
      sql.query(REVIEW_CARDS, [userId]),
      sql.query(SENSES, [userId]),
      sql.query(LATEST_DAY, [userId]),
      sql.query(LATEST_WEEK, [userId]),
    ],
    READ_ONLY,
  )
  const { days, weeks } = buildCalendar(toCalendarRows(results.slice(0, CALENDAR_QUERIES)))
  const tiers: TierCounts = { shaky: 0, sticking: 0, learned: 0 }
  for (const tier of liveTiers(toCards(results[CALENDAR_QUERIES]), toSenses(results[CALENDAR_QUERIES + 1])).values())
    tiers[tier] += 1
  const notes = latestNotes(results[CALENDAR_QUERIES + 2][0], results[CALENDAR_QUERIES + 3][0])
  return { today, days, weeks, tiers, ...notes }
}

export const readRecordsDay = async (sql: Sql, userId: string, timeZone: string, day: string): Promise<RecordsDay> => {
  const range = { start: day, end: day }
  const [results, review] = await Promise.all([
    sql.transaction(
      [
        ...calendarQueries(sql, userId, timeZone, range),
        savedQuery(sql, userId, timeZone, range),
        sql.query(
          `select a.slug, a.sentence_text, a.body->>'translation_zh' as translation,
             coalesce((select json_agg(distinct u.selected_text) from units u
               where u.user_id = a.user_id and u.slug = a.slug and u.sentence_text = a.sentence_text
                 and u.deleted_at is null and u.kind = 'selection' and u.selected_text is not null), '[]'::json) as marks
           from sentence_analyses a
           where a.user_id = $1 and a.status = 'done' ${within("a.created_at", range)}
           order by a.created_at`,
          [userId, timeZone, day, day],
        ),
        sql.query(
          `select id, seen_at, body from mentor_notes
           where user_id = $1 and kind = 'day_summary' and period = $2 and status = 'done'`,
          [userId, day],
        ),
      ],
      READ_ONLY,
    ),
    readDay(sql, userId, day),
  ])

  const rows = toCalendarRows(results.slice(0, CALENDAR_QUERIES))
  const { days } = buildCalendar(rows)
  const numbers = days[day] ?? {
    episodes: [],
    listenedSeconds: 0,
    reviewed: 0,
    learned: 0,
    saved: 0,
    explained: 0,
    asked: 0,
    practised: 0,
    shadowed: 0,
  }
  const [saved, explained, notes] = results.slice(CALENDAR_QUERIES)
  const noteRow = notes[0]
  const parsed = noteRow ? parseDayNote(noteRow.body) : null
  const listId = parsed?.next?.from === "list" ? parsed.next.overviewId : null
  const [overviews = [], cards = [], units = []] = listId
    ? await sql.transaction(
        [
          sql.query(
            `select id, period, created_at, body from mentor_notes
             where id = $1 and user_id = $2 and kind = 'mentor_overview' and status = 'done'`,
            [listId, userId],
          ),
          sql.query(CARDS, [userId]),
          sql.query(NAMES, [userId]),
        ],
        READ_ONLY,
      )
    : []
  const list = overviews[0] ? await practiseList(sql, userId, overviews[0], cards, units) : null

  return {
    day,
    empty: dayIsEmpty(numbers),
    listenedSeconds: numbers.listenedSeconds,
    episodes: numbers.episodes,
    brief: briefListens(
      numbers.episodes,
      rows.listening
        .filter(row => row.day === day && row.seconds > 0)
        .map(row => ({ slug: row.slug, seconds: row.seconds, last: Date.parse(row.last) })),
    ),
    review: review.detail,
    saved: saved.map(toSavedRow),
    shadowed: numbers.shadowed,
    explained: explained.map(row => ({
      slug: String(row.slug),
      sentenceText: String(row.sentence_text),
      translation: typeof row.translation === "string" && row.translation !== "" ? row.translation : null,
      marks: Array.isArray(row.marks) ? row.marks.filter((mark): mark is string => typeof mark === "string") : [],
    })),
    note:
      noteRow && parsed
        ? {
            id: String(noteRow.id),
            seen: noteRow.seen_at !== null,
            comment: parsed.comment,
            lead: parsed.lead,
            sections: parsed.sections,
            next: parsed.next,
            list: list && {
              overviewId: list.overviewId,
              period: list.period,
              week: list.week,
              practise: list.practise,
              shadow: list.shadow,
            },
          }
        : null,
    sessionSummary: review.summary.state === "done" ? review.summary.summary : null,
  }
}

export const readRecordsWeek = async (
  sql: Sql,
  userId: string,
  timeZone: string,
  start: string,
): Promise<RecordsWeek> => {
  const monday = mondayOf(start)
  const dayKeys = weekDays(monday)
  const end = dayKeys[6]
  const [results, review] = await Promise.all([
    sql.transaction(
      [
        ...calendarQueries(sql, userId, timeZone, { start: monday, end }),
        sql.query(
          `select id, period, seen_at, created_at, body from mentor_notes
         where user_id = $1 and kind = 'mentor_overview' and status = 'done'
           and body->'week'->>'start' = $2
         order by period desc limit 1`,
          [userId, monday],
        ),
        sql.query(CARDS, [userId]),
        sql.query(NAMES, [userId]),
        sql.query(
          `select min(session_id) as day from review_attempts
           where user_id = $1 and applied_at is not null and interval_before >= 0
             and interval_before <= ${LEARNED_AFTER_DAYS} and interval_after > ${LEARNED_AFTER_DAYS}
           group by lemma_key, sense_no`,
          [userId],
        ),
        sql.query(
          `select min(session_id) as day from review_attempts
           where user_id = $1 and applied_at is not null and interval_before is not null`,
          [userId],
        ),
      ],
      READ_ONLY,
    ),
    readWeekReview(sql, userId, dayKeys),
  ])

  const rows = toCalendarRows(results.slice(0, CALENDAR_QUERIES))
  const { days } = buildCalendar(rows)
  const values = Object.values(days)
  const sum = (pick: (day: (typeof values)[number]) => number) => values.reduce((total, day) => total + pick(day), 0)

  const heard = new Map<string, { slug: string; seconds: number; last: number }>()
  for (const row of rows.listening) {
    const seen = heard.get(row.slug)
    heard.set(row.slug, {
      slug: row.slug,
      seconds: (seen?.seconds ?? 0) + row.seconds,
      last: Math.max(seen?.last ?? 0, Date.parse(row.last)),
    })
  }

  const episodes = dayEpisodes(rows.completions, [...heard.values()]).map(episode => ({
    ...episode,
    seconds: Math.round(episode.seconds),
  }))
  const [overviews, cards, units, firstLearned, firstReviewed] = results.slice(CALENDAR_QUERIES)
  const overview = overviews[0]
  const list = overview ? await practiseList(sql, userId, overview, cards, units) : null
  const since = firstReviewed[0]?.day

  return {
    start: monday,
    end,
    practisedDays: values.filter(day => !dayIsEmpty(day)).length,
    listenedSeconds: sum(day => day.listenedSeconds),
    episodes,
    brief: briefListens(episodes, [...heard.values()]),
    reviewed: sum(day => day.reviewed),
    learned: sum(day => day.learned),
    review,
    saved: sum(day => day.saved),
    explained: sum(day => day.explained),
    shadowed: countShadowed(rows.shadowed),
    note:
      overview && list
        ? {
            id: String(overview.id),
            overviewId: list.overviewId,
            period: list.period,
            seen: overview.seen_at !== null,
            summary: list.body.summary,
            review: list.body.review,
            learned: list.body.review
              ? learnedSeries(
                  firstLearned.map(row => String(row.day)),
                  typeof since === "string" ? since : null,
                  monday,
                )
              : null,
            practise: list.practise,
            shadow: list.shadow,
          }
        : null,
  }
}

export const markRecordSeen = async (sql: Sql, userId: string, id: string) => {
  await sql.query(
    `update mentor_notes set seen_at = now()
     where id = $1 and user_id = $2 and seen_at is null
       and (kind = 'day_summary' or (kind = 'mentor_overview' and body->'week' is not null))`,
    [id, userId],
  )
}
