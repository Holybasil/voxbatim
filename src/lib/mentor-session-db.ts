import { randomUUID } from "crypto"

import { answeredType } from "../../shared/practice-options.ts"
import { WEAKNESS_NAMES, isWeakness } from "../../shared/weakness.ts"
import { type AnswerTable, SHOWN } from "./answer-rows"
import { READ_ONLY, type Sql } from "./db"
import { learnerDayKey } from "./learner-context"
import { mentionsForm } from "./library-search"
import { patternsOf } from "./mentor-db"
import { parseOverviewBody } from "./mentor-overview"
import { type HiddenAnswer, answerNames, cleanFollowUps, periodRow, revealsAnswer } from "./mentor-page-context"
import type { ChatMessage, ChatRecord } from "./mentor-panel-prompts"
import { type DigestAttempt, digestLabel, practiceDigest } from "./practice-digest"
import {
  type LessonBody,
  type LessonQuestion,
  type PracticeAnswer,
  isChoice,
  parseLessonBody,
  parsePracticeAnswer,
  withFills,
} from "./practice-flow"
import { SHADOWING_DAYS, cardPractice, digestShadow, lastTakeAt, readLines, shadowingText } from "./shadow-digest"
import { SHADOW_TAKE_COLUMNS, toShadowRows } from "./shadow-takes-db"

export const CHAT_PAGE = 50
export const SAVED_IN_CHAT = 30
export const PRACTICE_RECORD_ID = "practice:today"
export const SHADOWING_RECORD_ID = "shadowing:recent"
const SHADOW_CARD_WEEKS = 4

const toChatMessage = (row: Record<string, unknown>): ChatMessage => {
  const body = (row.body ?? {}) as Record<string, unknown>
  return {
    id: String(row.id),
    role: row.role === "user" ? "user" : "mentor",
    text: typeof body.text === "string" ? body.text : "",
    basedOn: Array.isArray(body.basedOn) ? body.basedOn.filter(item => typeof item === "string") : [],
    page: typeof body.page === "string" ? body.page : null,
    createdAt: new Date(String(row.created_at)).toISOString(),
    ...(body.stopped === true ? { stopped: true } : {}),
    ...(body.outOfScope === true ? { outOfScope: true } : {}),
    ...(Array.isArray(body.followUps) ? { followUps: cleanFollowUps(body.followUps) } : {}),
  }
}

export const chatTable = (sessionId: string): AnswerTable<ChatMessage> => ({
  name: "mentor_chat_messages",
  text: "body->>'text'",
  stoppedAs: text => `body = jsonb_build_object('stopped', true, 'text', ${text})`,
  columns: "id, role, body, created_at",
  owner: { session_id: sessionId },
  answerRole: "mentor",
  toMessage: toChatMessage,
})

export const ensureScopeSession = (sql: Sql, userId: string, sessionId: string) =>
  sql.query(`insert into mentor_sessions (id, user_id, kind) values ($1, $2, 'main') on conflict (id) do nothing`, [
    sessionId,
    userId,
  ])

export const openPracticeSession = async (sql: Sql, userId: string) => {
  const id = randomUUID()
  await sql.query(`insert into mentor_sessions (id, user_id, kind) values ($1, $2, 'practice')`, [id, userId])
  return id
}

export const isOpenPracticeSession = async (sql: Sql, userId: string, sessionId: string) => {
  const rows = await sql.query(
    `select 1 from mentor_sessions where id = $1 and user_id = $2 and kind = 'practice' and ended_at is null`,
    [sessionId, userId],
  )
  return rows.length > 0
}

export const endPracticeSession = (sql: Sql, userId: string, sessionId: string) =>
  sql.query(
    `update mentor_sessions set ended_at = now()
     where id = $1 and user_id = $2 and kind = 'practice' and ended_at is null`,
    [sessionId, userId],
  )

export interface StoredLesson {
  id: string
  body: LessonBody
}

const LESSON_COLUMNS = `l.id, l.body,
  (select coalesce(json_agg(s.body order by s.created_at, s.id), '[]'::json) from mentor_lessons s
    where s.user_id = l.user_id and s.overview_id = l.overview_id and s.id <> l.id) as siblings`

const toLesson = (row: Record<string, unknown> | undefined): StoredLesson | null => {
  if (!row) return null
  const body = parseLessonBody(row.body)
  if (!body) return null
  const siblings = Array.isArray(row.siblings) ? row.siblings.flatMap(item => parseLessonBody(item) ?? []) : []
  return { id: String(row.id), body: withFills(body, String(row.id), siblings) }
}

export const readLessonFor = async (sql: Sql, userId: string, overviewId: string, profileId: string) => {
  const rows = await sql.query(
    `select ${LESSON_COLUMNS} from mentor_lessons l where l.user_id = $1 and l.overview_id = $2 and l.profile_id = $3`,
    [userId, overviewId, profileId],
  )
  return toLesson(rows[0])
}

export const readLesson = async (sql: Sql, userId: string, lessonId: string) => {
  const rows = await sql.query(`select ${LESSON_COLUMNS} from mentor_lessons l where l.user_id = $1 and l.id = $2`, [
    userId,
    lessonId,
  ])
  return toLesson(rows[0])
}

export const answeredQuestions = async (sql: Sql, userId: string, lessonId: string) => {
  const rows = await sql.query(
    `select question_id from mentor_practice_attempts where user_id = $1 and lesson_id = $2`,
    [userId, lessonId],
  )
  return new Set(rows.map(row => String(row.question_id)))
}

export const recordAttempt = async (
  sql: Sql,
  attempt: {
    userId: string
    sessionId: string
    lessonId: string
    questionId: string
    answer: PracticeAnswer
    correct: boolean
  },
) =>
  sql
    .query(
      `insert into mentor_practice_attempts (id, user_id, session_id, lesson_id, question_id, answer, correct)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (lesson_id, question_id) do update set lesson_id = excluded.lesson_id
     where mentor_practice_attempts.user_id = excluded.user_id
     returning answer`,
      [
        randomUUID(),
        attempt.userId,
        attempt.sessionId,
        attempt.lessonId,
        attempt.questionId,
        JSON.stringify(attempt.answer),
        attempt.correct,
      ],
    )
    .then(rows => (rows[0] ? parsePracticeAnswer(rows[0].answer) : null))

const answeredText = (question: LessonQuestion | undefined, answer: unknown) => {
  const { choice, text } = (answer ?? {}) as { choice?: unknown; text?: unknown }
  if (question && isChoice(question) && typeof choice === "number") return question.options[choice] ?? ""
  return typeof text === "string" ? text : ""
}

const expectedText = (question: LessonQuestion) =>
  isChoice(question) ? question.options[question.answer] : question.span

export const readSessionTurns = async (sql: Sql, userId: string, sessionId: string) => {
  const rows = await sql.query(
    `select a.question_id, a.answer, a.correct, l.body
     from mentor_practice_attempts a join mentor_lessons l on l.id = a.lesson_id and l.user_id = a.user_id
     where a.user_id = $1 and a.session_id = $2 order by a.answered_at asc`,
    [userId, sessionId],
  )
  return rows.flatMap(row => {
    const question = parseLessonBody(row.body)?.questions.find(item => item.id === row.question_id)
    if (!question) return []
    return [
      { question: question.sentence, answered: answeredText(question, row.answer), correct: row.correct === true },
    ]
  })
}

export const readChat = async (sql: Sql, userId: string, sessionId: string, since: Date, limit = CHAT_PAGE) => {
  const rows = await sql.query(
    `select id, role, body, created_at from (
       select id, role, body, created_at from mentor_chat_messages
       where user_id = $1 and session_id = $2 and created_at >= $3
         and ${SHOWN} order by created_at desc limit $4
     ) recent order by created_at asc`,
    [userId, sessionId, since.toISOString(), limit],
  )
  return rows.map(toChatMessage)
}

export const notePage = async (sql: Sql, userId: string, id: string, page: string) => {
  const rows = await sql.query(
    `update mentor_chat_messages set body = body || jsonb_build_object('page', $3::text)
     where id = $1 and user_id = $2 and role = 'user' returning id, role, body, created_at`,
    [id, userId, page],
  )
  return rows[0] ? toChatMessage(rows[0]) : null
}

const profileText = (row: Record<string, unknown>) => {
  const note = String(row.note_zh)
  if (row.kind === "habit") return `Learning habit: ${note}`
  if (row.kind === "pronunciation") return `Pronunciation: ${note}`
  const trouble = [
    isWeakness(row.weakness)
      ? `${WEAKNESS_NAMES[row.weakness]}${typeof row.confused_with === "string" ? ` with “${row.confused_with}”` : ""}`
      : null,
    typeof row.problem === "string" ? row.problem : null,
  ].filter(part => part !== null)
  return `${String(row.display ?? row.lemma_key)}${trouble.length ? ` (${trouble.join(", ")})` : ""}: ${note}`
}

export interface ChatContext {
  goal: string | null
  profile: ChatRecord[]
  saved: ChatRecord[]
  practice: ChatRecord | null
  shadowing: ChatRecord | null
  labels: Map<string, string>
}

const textOf = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value))

export const readChatContext = async (
  sql: Sql,
  userId: string,
  message: string,
  day: { dayStart: Date; dayEnd: Date },
  episodeNames: ReadonlyMap<string, string>,
  hidden: readonly HiddenAnswer[] = [],
  lemmas: ReadonlySet<string> | null = null,
): Promise<ChatContext> => {
  const shadowSince = new Date(day.dayEnd.getTime() - SHADOWING_DAYS * 86_400_000)
  const [allProfileRows, allUnitRows, allAttemptRows, shadowRows, overviewRows] = await sql.transaction(
    [
      sql.query(
        `select p.id, p.kind, p.lemma_key, p.problem, p.weakness, p.confused_with, p.note_zh,
           (select u.lemma_display from units u
            where u.user_id = p.user_id and u.lemma_key = p.lemma_key and u.deleted_at is null
              and u.lemma_display is not null
            order by u.created_at desc limit 1) as display
         from learner_profile p
         where p.user_id = $1 and p.retired_at is null and p.kind <> 'pattern'
         order by p.updated_at desc`,
        [userId],
      ),
      sql.query(
        `select id, coalesce(lemma_display, selected_text) as display, lemma_key, slug, sentence_text,
           search_patterns, created_at
         from units
         where user_id = $1 and deleted_at is null and kind = 'selection'
         order by created_at desc`,
        [userId],
      ),
      sql.query(
        `select a.question_id, a.answer, a.correct, l.body, p.kind, p.lemma_key, p.note_zh,
           (select u.lemma_display from units u
            where u.user_id = p.user_id and u.lemma_key = p.lemma_key and u.deleted_at is null
              and u.lemma_display is not null
            order by u.created_at desc limit 1) as display
         from mentor_practice_attempts a
         join mentor_lessons l on l.id = a.lesson_id and l.user_id = a.user_id
         left join learner_profile p on p.id = l.profile_id and p.user_id = a.user_id
         where a.user_id = $1 and a.answered_at >= $2 and a.answered_at < $3
         order by a.answered_at asc`,
        [userId, day.dayStart.toISOString(), day.dayEnd.toISOString()],
      ),
      sql.query(
        `select ${SHADOW_TAKE_COLUMNS}
         from shadow_attempts
         where user_id = $1 and created_at >= $2 and created_at < $3
         order by created_at asc`,
        [userId, shadowSince.toISOString(), day.dayEnd.toISOString()],
      ),
      sql.query(
        `select jsonb_build_object('shadow', body->'shadow') as body from mentor_notes
         where user_id = $1 and kind = 'mentor_overview' and status = 'done'
         order by period desc limit ${SHADOW_CARD_WEEKS}`,
        [userId],
      ),
    ],
    READ_ONLY,
  )
  const names = hidden.map(answer => [
    ...answerNames(answer),
    ...allUnitRows.flatMap(row => (row.lemma_key === answer.lemmaKey ? [String(row.display)] : [])),
  ])
  const shown =
    (...fields: string[]) =>
    (row: Record<string, unknown>) =>
      hidden.every(
        (answer, at) =>
          row.lemma_key !== answer.lemmaKey &&
          !fields.some(name => row[name] != null && revealsAnswer(answer, names[at], textOf(row[name]))),
      )
  const inPeriod = periodRow(lemmas)
  const profileRows = allProfileRows.filter(shown("note_zh", "problem", "display")).filter(inPeriod)
  const unitRows = allUnitRows.filter(shown("display", "sentence_text")).filter(inPeriod)
  const attemptRows = allAttemptRows.filter(shown("note_zh", "display", "body"))

  const labels = new Map<string, string>()
  let goal: string | null = null
  const profile: ChatRecord[] = []
  for (const row of profileRows) {
    if (row.kind === "goal") {
      goal = String(row.note_zh)
      continue
    }
    const id = `profile:${String(row.id)}`
    profile.push({ id, text: profileText(row) })
    labels.set(id, row.kind === "expression" ? String(row.display ?? row.lemma_key) : String(row.note_zh))
  }

  const profileLemmas = new Set(profileRows.flatMap(row => (row.kind === "expression" ? [String(row.lemma_key)] : [])))
  const saved = unitRows
    .filter(
      row =>
        mentionsForm(message, [String(row.display), ...patternsOf(row.search_patterns)]) ||
        profileLemmas.has(String(row.lemma_key)),
    )
    .slice(0, SAVED_IN_CHAT)
    .map(row => {
      const id = `unit:${String(row.id)}`
      const savedOn = learnerDayKey(String(row.created_at))
      labels.set(id, String(row.display))
      return {
        id,
        text: `${String(row.display)} — saved ${savedOn} from 《${episodeNames.get(String(row.slug)) ?? String(row.slug)}》: “${String(row.sentence_text)}”`,
      }
    })

  const attempts = attemptRows.flatMap((row): DigestAttempt[] => {
    const question = parseLessonBody(row.body)?.questions.find(item => item.id === row.question_id)
    if (!question) return []
    return [
      {
        item: row.kind === "pattern" ? String(row.note_zh) : String(row.display ?? question.span),
        type: answeredType(question.type, row.answer),
        span: question.span,
        sentence: question.sentence,
        answered: answeredText(question, row.answer),
        expected: expectedText(question),
        correct: row.correct === true,
      },
    ]
  })
  const digest = practiceDigest(attempts)
  let practice: ChatRecord | null = null
  if (digest) {
    practice = { id: PRACTICE_RECORD_ID, text: `Today’s practice so far, latest first:\n${digest.text}` }
    labels.set(PRACTICE_RECORD_ID, digestLabel(digest))
  }

  const takes = toShadowRows(shadowRows)
  const todayTakes = takes.filter(row => Date.parse(row.at) >= day.dayStart.getTime())
  const lastTake = lastTakeAt(takes)
  const shadowed = shadowingText(
    digestShadow(takes),
    {
      digest: digestShadow(todayTakes),
      lines: readLines(todayTakes),
      cards: cardPractice(
        todayTakes,
        overviewRows.flatMap(row =>
          (parseOverviewBody(row.body)?.shadow ?? []).flatMap(card =>
            card.lines.map(line => ({ word: card.word, slug: line.slug, sentence: line.sentence })),
          ),
        ),
      ),
      minutesAgo: lastTake === null ? null : Math.max(0, Math.round((Date.now() - Date.parse(lastTake)) / 60_000)),
    },
    text => hidden.some((answer, at) => revealsAnswer(answer, names[at], text)),
  )
  let shadowing: ChatRecord | null = null
  if (shadowed) {
    shadowing = { id: SHADOWING_RECORD_ID, text: shadowed }
    labels.set(SHADOWING_RECORD_ID, `Shadowing, last ${SHADOWING_DAYS} days`)
  }

  return { goal, profile, saved, practice, shadowing, labels }
}
