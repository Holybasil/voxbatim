#!/usr/bin/env node

/**
 * The mentor's nightly run, for every account with a saved expression, a listening row, a review
 * answer or a shadowing take.
 *
 *   node --env-file-if-exists=.env.local scripts/mentor/daily.ts --dry-run --out <dir> [--today YYYY-MM-DD] [--force-week] [--only plan] [--user <sub>]
 *   node --env-file-if-exists=.env.local scripts/mentor/daily.ts --apply --out <dir> [--today YYYY-MM-DD] [--force-week] [--only plan] [--user <sub>]
 *   node --env-file-if-exists=.env.local scripts/mentor/daily.ts --dry-run|--apply --out <dir> --user <sub> [--rewrite-week <Monday>] [--rewrite-days <day,…>]
 *   node --env-file-if-exists=.env.local scripts/mentor/daily.ts --apply --out <dir> --user <sub> --apply-from <dir>/<user>.rewrite.json
 *
 * `--today` is the day the run counts back from (default: today). A day starts at midnight of the
 * `utcOffset` in `shared/settings.json`. Both modes read the database and call `claude -p`, and leave `<dir>/<user>.json` with every day record and the weekly plan
 * that would be written, and why the weekly part ran or not. `--dry-run` writes nothing to the database.
 *
 * First, for every user, the day records: one `mentor_notes` row per day (`kind = 'day_summary'`,
 * `period` = the day, `status = 'done'`) for the seven days before today, never a day before the user's
 * first record; a user with none yet starts at yesterday, so nothing before the first run is backfilled.
 * A day is written when it has no row, rewritten with `seen_at` cleared when something
 * happened on it after its row's `updated_at`, retried when its row has activity but no notes, and
 * rewritten once when its row was written before shadowing was read (`body.version` 1) and the day has
 * shadowing (a retry or such a rewrite that gets no notes leaves the row as it was). Review counts by
 * learning day (`session_id`), all else by the calendar day. A day with no listening, review, save,
 * explanation, follow-up, practice or shadowing is written as empty with no model call; any other day
 * gets one `claude -p` call, plus one retry when nothing in its answer holds, for the day's notes
 * (Worth remembering, Got it today, Come back to these, their rows chosen by `scripts/lib/day-picks.ts`
 * and only written by the mentor) and a Next step (last week's list first, an item shown on either of the two
 * days before resting, `scripts/lib/next-step.ts`), one day at a time in date order. A day whose notes still
 * fail is written without them and makes the run exit 1. Under `--apply` each user's day records are written
 * in one transaction.
 *
 * Then today's review, for every account with a saved expression (`--only plan` runs this step alone,
 * `--user` limits every step to one account). An account that already has today's
 * `mentor_notes` row of `kind = 'daily_plan'` is skipped without a model call, so a second run the same
 * day changes nothing. Otherwise every card due before today ends goes in, most overdue first, then up
 * to ten new cards while thirty or fewer review cards are due, at most 25 in all (the rest are counted as
 * carried over); a day with nothing due and nothing answered gets five cards brought forward. A mature
 * card with no library line left gets a mentor sentence: the newest unanswered
 * one already written for it, copied under today's id and `session_id`, or else one written by
 * `claude -p` (one call per account) with the prompt in `shared/review-prompts.json`; a sentence that fails the
 * check and a failed call fall back on the saved sentence. Under `--apply` the sentence rows (`review_attempts`,
 * `source = 'generated'`) and the plan (`period` = today, `body` = what the page reads) are written in
 * one transaction; `<dir>/<user>.plan.json` holds the plan either way.
 *
 * Then the weekly part, when the previous Monday-to-Sunday week has no `mentor_overview` whose
 * `body.week.start` is that Monday (normally Monday's run, or Tuesday's when Monday's wrote none), or when
 * `--force-week` is passed. It reads up to five batches of 300 new facts into the profile (the rest wait
 * a week), giving each unmastered expression a weakness, ranks the unmastered expressions to practise and
 * asks `claude -p` for each one's lesson, shaped by its weakness, then for the weekly review's four
 * sections from what the profile says changed, retrying only the sections that fail their check. The summary also reads that week's shadowing and the four weeks before it,
 * and picks up to three words to practise from the words read badly most often, each with up to three
 * lines (`body.shadow`). `--apply` checks the plan and writes the profile, an overview with
 * `period` = today and `body.week` = `{ start, end }` (`seen_at` cleared), its lessons and the tier
 * snapshot in one transaction, by id, or nothing for that user. When there was something to practise but
 * no lesson survived, the overview is left unwritten so the last one stays on the panel and the next night
 * tries the week again, and the run exits 1. On any other night no profile, lessons or overview are
 * written.
 *
 * After that, its own step per user: up to 60 saved expressions not yet looked at, oldest first,
 * are linked against the whole collection in batches of 25, generated and reviewed by `claude -p` (three
 * calls at a time, 10 minutes each at most). Each batch re-reads the stored relations and, under
 * `--apply`, writes its relations, rank changes and marks in one transaction before the next starts.
 * No batch starts once 40 minutes have passed since the run started; those expressions wait for the next
 * night and that is not a failure. A failed batch writes and marks nothing for itself, keeps the batches
 * already written, and makes the run exit 1. `<dir>/<user>.links.json` holds every batch's outcome.
 * `--dry-run` calls no model for this step and only reports how many expressions it would link.
 *
 * Under `--apply`, after a user's day records and again after their weekly summary is written, the new
 * recap is pushed to every device that turned notifications on (`scripts/mentor/push.ts` is the same
 * step on its own). A push that fails is only noted in `<dir>/<user>.json` under `push`; it never fails
 * the run.
 *
 * `--rewrite-week` and `--rewrite-days` run only a one-off rewrite for one user, nothing else: the week's
 * overview is planned again from that week's facts (the profile only gains weaknesses, sounds and habits,
 * and what changed is taken by evidence date), then each day is planned again against it; `--apply`
 * updates those rows by id (`scripts/lib/rewrite.ts`) and writes no profile build. `<dir>/<user>.rewrite.json`
 * holds both plans. `--apply --apply-from <that file> --user <sub>` writes a dry run's plans exactly as they
 * were reviewed, in one transaction, without asking the model again.
 */
import { neon } from "@neondatabase/serverless"
import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { LEARNER_UTC, dayKey, dayStartOf } from "../../shared/day.ts"
import { TRANSLATION_FILE, promptText } from "../../shared/language.ts"
import { answeredType } from "../../shared/practice-options.ts"
import { lessonDone, shadowWordDone } from "../../shared/practise-progress.ts"
import { spanIndex } from "../../shared/review.ts"
import { type ShadowRow, darkOf } from "../../shared/shadow.ts"
import { type ClaudeOptions, NO_TOKENS, type Tokens, addTokens, formatTokens, runClaude } from "../lib/claude-cli.ts"
import { readCsv } from "../lib/csv.ts"
import {
  DAYS_BACK,
  DAY_SUMMARY_VERSION,
  checkDayBody,
  dayBody,
  dayBounds,
  dayNoteState,
  daysToWrite,
  isEmptyDay,
  lastActivityByDay,
  mapLimit,
  needsWeek,
  shadowedDays,
  shouldWriteDay,
  summariseDay,
  weekBounds,
} from "../lib/day-record.ts"
import { checkDatabaseUrl, describe } from "../lib/db-errors.ts"
import {
  NIGHTLY_BUDGET_MS,
  NIGHTLY_MAX,
  lemmasOf,
  linkNight,
  nightlyWrites,
  toLinkUnit,
  uncheckedLemmas,
} from "../lib/expression-links.ts"
import { annotationLines } from "../lib/gha-annotations.ts"
import { buildIndex } from "../lib/library-matches.ts"
import {
  PRACTISE_MAX,
  addDayKey,
  findSentences,
  lineKey,
  locateForm,
  rankPractise,
  recentMisses,
  toSeconds,
} from "../lib/mentor-candidates.ts"
import {
  DAILY_VERSION,
  DAY_SCHEMA,
  DAY_SYSTEM,
  type Evidence,
  LESSON_SYSTEM,
  PROFILE_SYSTEM,
  type ProfileExpression,
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM,
  WEAKNESS_NAMES,
  analysisFact,
  changedFromEvidence,
  changedThisWeek,
  checkDay,
  checkProfile,
  checkSummary,
  dayMessage,
  dayPicks,
  lessonMessage,
  lessonSchema,
  lineKeys,
  mergeEvidence,
  mustTag,
  parseSenseKey,
  profileMessage,
  profileSchema,
  questionFact,
  senseKey,
  shadowFact,
  shadowOverview,
  summaryMessage,
} from "../lib/mentor-daily.ts"
import { NEXT_REST_DAYS, chooseNext, listCandidates, nextRotation, offListChoices, refOf } from "../lib/next-step.ts"
import {
  CONTEXT_EPISODES,
  type PracticeQuestion,
  type PracticeSentence,
  QUESTIONS_MIN,
  assembleQuestions,
  checkQuestion,
  fitsWeakness,
} from "../lib/practice-items.ts"
import { type PushReport, describePush, pushRecaps, vapidFromEnv } from "../lib/push-send.ts"
import { buildLibraryIndex } from "../lib/review-library.ts"
import {
  checkContexts,
  contextItems,
  contextMessage,
  planBody,
  planDay,
  resolveSentences,
  reuseSentences,
  wantsSentence,
} from "../lib/review-plan.ts"
import { reportStatements, rewriteStatements } from "../lib/rewrite.ts"
import {
  SHADOW_LINES_MAX,
  SHADOW_WEEKS_BACK,
  SHADOW_WORDS_MAX,
  shadowCandidates,
  weekShadow,
} from "../lib/shadow-digest.ts"
import { cardKey, liveTiers } from "../lib/tiers.ts"
import { unitsQuery } from "../lib/unit-anchors.ts"

const BASE = "public/podcast-folder"
const FIRST_RUN_DAYS = 30
const FACTS_MAX = 300
const FACT_BATCHES_MAX = 5
const AVOID_DAYS = 30
const SENTENCES_PER_EXPRESSION = 4
const CONTRAST_LINES = 2
const OVERVIEW_VERSION = 2
const LIST_OVERVIEWS = `user_id = $1 and kind = 'mentor_overview' and status = 'done' and period <= $2
  and id in (select id from mentor_notes where user_id = $1 and kind = 'mentor_overview' and status = 'done'
    and period <= $2 order by period desc limit 3)`
const WRONG_ANSWERS_SHOWN = 3
const PROFILE_WRITES_MAX = 200
const MODEL_TIMEOUT_MS = 15 * 60_000
const LINK_TIMEOUT_MS = 10 * 60_000
const LINK_CONCURRENCY = 3
const STARTED_AT = Date.now() - process.uptime() * 1000
const GRADES = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" }
const READ_ONLY = { isolationLevel: "RepeatableRead", readOnly: true } as const
const readShared = name => JSON.parse(readFileSync(new URL(`../../shared/${name}.json`, import.meta.url), "utf8"))
const REVIEW_CONTRACT = readShared("review")
const REVIEW_PROMPTS = readShared("review-prompts")
const CONTEXT_MODEL = { model: "sonnet", effort: "medium" }

type Week = ReturnType<typeof weekBounds>

interface ProfileRow {
  id: string
  kind: string
  lemmaKey: string | null
  senseNo: number | null
  problem: string | null
  weakness: string | null
  confusedWith: string | null
  noteZh: string
  members: { word?: string; sound?: string }[]
  word?: string | null
  sound?: string | null
  spoken: boolean | null
  evidence: Evidence[]
  createdAt: string | null
  existing?: boolean
}

interface ProfileOther {
  id: string | null
  noteZh: string
  change: string
  evidence: Evidence[]
  word?: string
  sound?: string
}

interface Lesson {
  profileId: string
  body: {
    whyZh: null
    examples: unknown[]
    intro: { expression: string; weakness: string | null; noteZh: string | null }
    questions: PracticeQuestion[]
  }
}

interface PractiseEntry {
  profileId: string
  kind: string
  lemmaKey: string
  senseNo: number
  weakness: string | null
  confusedWith: string | null
  reasons: string[]
}

type WeekPlan = Awaited<ReturnType<typeof planWeek>> & { knownProfileIds?: string[]; problems?: string[] }

type DayEntry = Awaited<ReturnType<typeof planDays>>["days"][number]

interface UserReport {
  userId: string
  today: string
  mode: string
  days: (DayEntry & { written: boolean })[]
  daysTokens: Tokens
  daysModel?: string | null
  daysError?: string
  week: object | null
  weekError?: string
  push?: { day?: PushReport; week?: PushReport }
}

const args = process.argv.slice(2)
const valueOf = (flag: string) => {
  const at = args.indexOf(flag)
  return at === -1 ? null : args[at + 1]
}
const notes: { level: string; message: string }[] = []
const note = (level: string, message: string) => notes.push({ level, message })
const annotate = () => {
  if (process.env.GITHUB_ACTIONS !== "true") return
  for (const line of annotationLines("Mentor daily", notes)) console.log(line)
}
process.on("uncaughtException", error => {
  console.error(error)
  note("error", `Crashed: ${error instanceof Error ? error.message : String(error)}`)
  annotate()
  process.exit(1)
})
const fail: (message: string) => never = message => {
  console.error(message)
  note("error", message)
  annotate()
  process.exit(1)
}

const dryRun = args.includes("--dry-run")
const apply = args.includes("--apply")
if (dryRun === apply) fail("pass exactly one of --dry-run or --apply")
const outDir = valueOf("--out")
if (!outDir) fail("--out <dir> is required")
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const rewriteWeek = valueOf("--rewrite-week")
const rewriteDays = (valueOf("--rewrite-days") ?? "").split(",").filter(Boolean)
const rewriting = args.includes("--rewrite-week") || args.includes("--rewrite-days")
if (rewriteWeek !== null && (!DAY_KEY.test(rewriteWeek) || new Date(`${rewriteWeek}T00:00:00Z`).getUTCDay() !== 1))
  fail("--rewrite-week takes a Monday, YYYY-MM-DD")
if (args.includes("--rewrite-days") && (rewriteDays.length === 0 || !rewriteDays.every(day => DAY_KEY.test(day))))
  fail("--rewrite-days takes YYYY-MM-DD days, comma-separated")
const today = rewriteWeek ? addDayKey(rewriteWeek, 7) : (valueOf("--today") ?? dayKey(new Date()))
if (!DAY_KEY.test(today)) fail("--today must be YYYY-MM-DD")
const forceWeek = args.includes("--force-week")
const only = valueOf("--only")
if (only !== null && only !== "plan") fail("--only takes plan")
const onlyUser = valueOf("--user")
if (args.includes("--user") && !onlyUser) fail("--user <sub> needs a sub")
if (rewriting && !onlyUser) fail("--rewrite-week and --rewrite-days need --user <sub>")
const applyFrom = valueOf("--apply-from")
if (applyFrom !== null && (!apply || !onlyUser || rewriting))
  fail("--apply-from <report> takes --apply and --user <sub>, without --rewrite-week or --rewrite-days")

const urlProblem = checkDatabaseUrl(process.env.DATABASE_URL, "scripts/mentor/daily.ts")
if (urlProblem) fail(urlProblem)
const sql = neon(process.env.DATABASE_URL!)

const readLibrary = () => {
  const list = JSON.parse(readFileSync(join(BASE, "index.json"), "utf8")) as { slug: string; name: string }[]
  return list.flatMap(entry => {
    const path = join(BASE, entry.slug, "index.csv")
    if (!existsSync(path)) return []
    return [{ slug: entry.slug, name: entry.name, lines: readCsv(path) }]
  })
}

const library = readLibrary()
const episodeName = new Map(library.map(episode => [episode.slug, episode.name]))
const libraryLines = buildIndex(
  library.map(episode => ({ slug: episode.slug, name: episode.name, lines: episode.lines.map(line => line.text) })),
).lines

const json = value => (typeof value === "string" ? JSON.parse(value) : value)
const text = value => (value === null || value === undefined ? null : String(value))
const iso = value => new Date(value).toISOString()

const readUsers = async () => {
  const { text: query, params } = unitsQuery([], null)
  const [units, listening, attempts, shadowing] = await sql.transaction(
    [
      sql.query(query, params),
      sql.query("select distinct user_id from episode_listening"),
      sql.query("select distinct user_id from review_attempts"),
      sql.query("select distinct user_id from shadow_attempts"),
    ],
    READ_ONLY,
  )
  return [...new Set([...units, ...listening, ...attempts, ...shadowing].map(row => String(row.user_id)))].sort()
}

const ownUnits = (rows, userId) =>
  rows
    .filter(row => String(row.user_id) === userId && row.kind === "selection" && row.lemma_key)
    .map(row => ({
      id: String(row.id),
      slug: String(row.slug),
      sentenceText: String(row.sentence_text),
      selectedText: text(row.selected_text),
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      display: text(row.lemma_display) ?? text(row.selected_text) ?? String(row.lemma_key),
      senseZh: text(row.sense_zh),
      searchPatterns: Array.isArray(json(row.search_patterns))
        ? json(row.search_patterns).filter(item => typeof item === "string")
        : [],
      createdAt: iso(row.created_at),
    }))

const toShadowRow = (row): ShadowRow => {
  const words = json(row.words)
  const rawWords = json(row.raw_words)
  return {
    at: iso(row.created_at),
    day: dayKey(new Date(row.created_at)),
    slug: String(row.slug),
    sentence: String(row.sentence_text),
    score: Number(row.score),
    words: Array.isArray(words) ? words : [],
    rawWords: Array.isArray(rawWords) ? rawWords : null,
  }
}

let shadowLines: { slug: string; text: string; seconds: number }[] | null = null
const shadowLibrary = () => {
  shadowLines ??= library.flatMap(episode =>
    episode.lines.map(line => ({
      slug: episode.slug,
      text: line.text,
      seconds: toSeconds(line.endTime) - toSeconds(line.startTime),
    })),
  )
  return shadowLines
}

const toCard = row => ({
  lemmaKey: String(row.lemma_key),
  senseNo: Number(row.sense_no),
  intervalDays: Number(row.interval_days ?? 0),
  suspended: Boolean(row.suspended),
})

const formsOf = (units, lemmaKey, senseNo) => [
  ...new Set(
    units
      .filter(unit => unit.lemmaKey === lemmaKey && unit.senseNo === senseNo)
      .flatMap(unit => [...unit.searchPatterns, unit.selectedText, unit.display])
      .filter(Boolean),
  ),
]

const readDays = async (userId: string, end = today, start: string | null = null) => {
  const back = addDayKey(end, -DAYS_BACK)
  const first = start !== null && start < back ? start : back
  const from = dayBounds(first).from
  const until = dayBounds(end).from
  const units = unitsQuery([], [userId])
  const [
    unitRows,
    attempts,
    firsts,
    listening,
    completions,
    analyses,
    questions,
    practice,
    shadowed,
    profile,
    notes,
    firstRecord,
    overviews,
    listLessons,
    listAnswers,
    listTakes,
  ] = await sql.transaction(
    [
      sql.query(units.text, units.params),
      sql.query(
        `select session_id, lemma_key, sense_no, kind, answer, reference_zh, grade, interval_before, interval_after,
             applied_at
           from review_attempts
           where user_id = $1 and applied_at is not null and session_id >= $2 and session_id < $3`,
        [userId, first, end],
      ),
      sql.query(
        `select distinct on (lemma_key, sense_no) lemma_key, sense_no, session_id
           from review_attempts
           where user_id = $1 and applied_at is not null and (lemma_key, sense_no) in (
             select lemma_key, sense_no from review_attempts
             where user_id = $1 and applied_at is not null and session_id >= $2 and session_id < $3)
           order by lemma_key, sense_no, applied_at`,
        [userId, first, end],
      ),
      sql.query(
        `select slug, seconds, listened_at from episode_listening
           where user_id = $1 and listened_at >= $2 and listened_at < $3`,
        [userId, from, until],
      ),
      sql.query("select slug, finished_at from episode_completions where user_id = $1", [userId]),
      sql.query(
        `select slug, sentence_text, created_at from sentence_analyses
           where user_id = $1 and status = 'done' and created_at >= $2 and created_at < $3 order by created_at`,
        [userId, from, until],
      ),
      sql.query(
        `select slug, sentence_text, content, created_at from mentor_messages
           where user_id = $1 and role = 'user' and created_at >= $2 and created_at < $3 order by created_at`,
        [userId, from, until],
      ),
      sql.query(
        `select a.correct, a.answered_at, l.profile_id
           from mentor_practice_attempts a join mentor_lessons l on l.id = a.lesson_id
           where a.user_id = $1 and a.answered_at >= $2 and a.answered_at < $3`,
        [userId, from, until],
      ),
      sql.query(
        `select slug, sentence_text, score, words, raw->'NBest'->0->'Words' as raw_words, created_at
           from shadow_attempts
           where user_id = $1 and created_at >= $2 and created_at < $3 order by created_at`,
        [userId, from, until],
      ),
      sql.query(
        `select id, lemma_key, sense_no, problem, weakness, note_zh from learner_profile
           where user_id = $1 and retired_at is null and kind = 'expression'`,
        [userId],
      ),
      sql.query(
        `select period, updated_at, body from mentor_notes
           where user_id = $1 and kind = 'day_summary' and period >= $2 and period < $3`,
        [userId, addDayKey(first, -NEXT_REST_DAYS), end],
      ),
      sql.query("select min(period) as first from mentor_notes where user_id = $1 and kind = 'day_summary'", [userId]),
      sql.query(
        `select id, period, created_at, body from mentor_notes where ${LIST_OVERVIEWS} order by period desc, created_at desc`,
        [userId, end],
      ),
      sql.query(
        `select id, overview_id, profile_id, body->'questions' as questions from mentor_lessons
           where user_id = $1 and overview_id in (select id from mentor_notes where ${LIST_OVERVIEWS})`,
        [userId, end],
      ),
      sql.query(
        `select a.lesson_id, a.question_id, a.answered_at
           from mentor_practice_attempts a join mentor_lessons l on l.id = a.lesson_id
           where a.user_id = $1 and l.overview_id in (select id from mentor_notes where ${LIST_OVERVIEWS})`,
        [userId, end],
      ),
      sql.query(
        `select slug, sentence_text, score, words, created_at from shadow_attempts
           where user_id = $1 and created_at >= (
             select coalesce(min(created_at), now()) from mentor_notes where ${LIST_OVERVIEWS})
           order by created_at`,
        [userId, end],
      ),
    ],
    READ_ONLY,
  )

  const own = ownUnits(unitRows, userId)
  const names = new Map(own.map(unit => [cardKey(unit.lemmaKey, unit.senseNo), unit.display]))
  const profileKeys = new Map(
    profile.map(row => [String(row.id), senseKey(String(row.lemma_key), Number(row.sense_no))]),
  )
  const fromMs = Date.parse(from)
  const untilMs = Date.parse(until)
  const inRange = at => Date.parse(at) >= fromMs && Date.parse(at) < untilMs
  return {
    units: own,
    profile: profile.map(row => ({
      id: String(row.id),
      key: senseKey(String(row.lemma_key), Number(row.sense_no)),
      problem: text(row.problem),
      weakness: text(row.weakness),
      noteZh: String(row.note_zh),
    })),
    lists: overviews.flatMap(row => {
      const body = json(row.body)
      if (!body?.week?.end) return []
      const lessons = listLessons.filter(lesson => String(lesson.overview_id) === String(row.id))
      return [
        {
          id: String(row.id),
          period: String(row.period),
          createdAt: iso(row.created_at),
          weekEnd: String(body.week.end),
          practise: Array.isArray(body.practise) ? body.practise : [],
          shadow: Array.isArray(body.shadow?.words) ? body.shadow.words : [],
          lessons: lessons.map(lesson => ({
            id: String(lesson.id),
            profileId: String(lesson.profile_id),
            questionIds: (Array.isArray(json(lesson.questions)) ? json(lesson.questions) : []).map(question =>
              String(question.id),
            ),
          })),
        },
      ]
    }),
    listAnswers: listAnswers.map(row => ({
      lessonId: String(row.lesson_id),
      questionId: String(row.question_id),
      at: iso(row.answered_at),
    })),
    listTakes: listTakes.map(row => toShadowRow({ ...row, raw_words: null })),
    firstRecord: firstRecord[0]?.first ? String(firstRecord[0].first) : null,
    nextShown: notes.map(row => ({ day: String(row.period), item: json(row.body)?.next?.item ?? null })),
    existing: notes
      .filter(row => String(row.period) >= first)
      .map(row => {
        return { period: String(row.period), updatedAt: iso(row.updated_at), ...dayNoteState(json(row.body)) }
      }),
    activity: {
      listening: listening.map(row => ({
        slug: String(row.slug),
        seconds: Number(row.seconds),
        at: iso(row.listened_at),
      })),
      completions: completions
        .map(row => ({ slug: String(row.slug), at: iso(row.finished_at) }))
        .filter(row => inRange(row.at)),
      saves: own
        .filter(unit => inRange(unit.createdAt))
        .map(unit => ({
          lemmaKey: unit.lemmaKey,
          senseNo: unit.senseNo,
          display: unit.display,
          slug: unit.slug,
          sentenceText: unit.sentenceText,
          at: unit.createdAt,
        })),
      analyses: analyses.map(row => ({
        slug: String(row.slug),
        sentenceText: String(row.sentence_text),
        at: iso(row.created_at),
      })),
      questions: questions
        .map(row => ({
          slug: String(row.slug),
          sentenceText: String(row.sentence_text),
          question: text(row.content),
          at: iso(row.created_at),
        }))
        .filter(row => row.question),
      practice: practice.map(row => ({
        correct: Boolean(row.correct),
        key: profileKeys.get(String(row.profile_id)) ?? null,
        at: iso(row.answered_at),
      })),
      shadowed: shadowed.map(toShadowRow),
      attempts: attempts.map(row => ({
        sessionId: String(row.session_id),
        lemmaKey: String(row.lemma_key),
        senseNo: Number(row.sense_no),
        display: names.get(cardKey(String(row.lemma_key), Number(row.sense_no))) ?? String(row.lemma_key),
        kind: String(row.kind),
        answer: text(row.answer),
        referenceZh: text(row.reference_zh),
        grade: row.grade === null ? null : Number(row.grade),
        intervalBefore: Number(row.interval_before),
        intervalAfter: Number(row.interval_after),
        appliedAt: iso(row.applied_at),
      })),
      firstSessions: new Map(
        firsts.map(row => [cardKey(String(row.lemma_key), Number(row.sense_no)), String(row.session_id)]),
      ),
    },
  }
}

const dayCounts = summary => ({
  listenedSeconds: summary.listenedSeconds,
  reviewed: summary.review.cards,
  rightFirst: summary.review.rightFirst,
  learned: summary.review.learned,
  saved: summary.saved.length,
  explained: summary.explained.length,
  asked: summary.asked.length,
  practice: summary.practice.answered,
  shadowed: summary.shadowed.lines,
})

const planDays = async (
  userId: string,
  {
    only = null,
    end = today,
    listOverride = null,
  }: { only?: string[] | null; end?: string; listOverride?: WeekPlan | null } = {},
) => {
  const data = await readDays(userId, end, only ? [...only].sort()[0] : null)
  if (listOverride?.overview)
    data.lists = data.lists.map(list =>
      list.id === listOverride.overviewId
        ? {
            ...list,
            weekEnd: listOverride.overview!.week.end,
            practise: listOverride.overview!.practise,
            shadow: listOverride.overview!.shadow?.words ?? [],
            lessons: listOverride.lessons.map(lesson => ({
              id: lesson.id,
              profileId: lesson.profileId,
              questionIds: lesson.body.questions.map(question => question.id),
            })),
          }
        : list,
    )
  const wanted = only
    ? only.map(day => ({ day, why: "rewrite" }))
    : daysToWrite({
        today,
        existing: data.existing,
        lastActivity: lastActivityByDay(data.activity),
        first: data.firstRecord,
        shadowed: shadowedDays(data.activity.shadowed),
      })
  if (wanted.length === 0) return { days: [], tokens: NO_TOKENS, model: null }
  let tokens = NO_TOKENS
  let model = null as string | null
  const ask = async (label: string, message: string) => {
    const reply = await runClaude(message, {
      systemPrompt: DAY_SYSTEM,
      jsonSchema: DAY_SCHEMA,
      timeoutMs: MODEL_TIMEOUT_MS,
    })
    tokens = addTokens(tokens, reply.tokens)
    model = reply.model ?? model
    console.log(`  ${label}: ${formatTokens(reply.tokens)}`)
    if (!reply.structured) throw new Error(`${label}: no structured answer`)
    return reply.structured
  }

  const titles = new Map(data.units.map(unit => [senseKey(unit.lemmaKey, unit.senseNo), unit.display]))
  const weaknessOf = new Map(data.profile.map(entry => [entry.id, entry.weakness]))
  const listFor = day => {
    const list = data.lists.find(entry => entry.weekEnd < day && entry.period <= day)
    if (!list) return null
    const until = Date.parse(dayBounds(day).until)
    const before = at => Date.parse(at) < until
    const answered = new Set(
      data.listAnswers
        .filter(answer => before(answer.at))
        .map(answer => `${answer.lessonId}\u0000${answer.questionId}`),
    )
    const takes = data.listTakes.filter(take => Date.parse(take.at) > Date.parse(list.createdAt) && before(take.at))
    const done = {
      rows: new Set(
        list.lessons
          .filter(lesson =>
            lessonDone(
              lesson.questionIds,
              new Set(lesson.questionIds.filter(id => answered.has(`${lesson.id}\u0000${id}`))),
            ),
          )
          .map(lesson => lesson.profileId),
      ),
      words: new Set(list.shadow.map(entry => entry.word).filter(word => shadowWordDone(word, takes))),
    }
    return {
      done,
      list: {
        overviewId: list.id,
        practise: list.practise.map(row => {
          const key = row.kind === "expression" ? senseKey(row.lemmaKey, row.senseNo) : null
          return {
            profileId: row.profileId,
            kind: row.kind,
            key,
            title: key ? (titles.get(key) ?? row.lemmaKey) : null,
            weakness: row.weakness ?? weaknessOf.get(row.profileId) ?? null,
          }
        }),
        shadow: list.shadow.map(entry => ({ word: entry.word })),
      },
    }
  }
  const nextBody = (choice, text, list) => {
    if (!choice || !text.textZh) return null
    const { item } = choice
    const fromList = choice.from === "list"
    return {
      textZh: text.textZh,
      from: choice.from,
      overviewId: fromList ? list.overviewId : null,
      item:
        item.kind === "shadow"
          ? { kind: "shadow", word: item.word }
          : {
              kind: "expression",
              profileId: fromList ? item.profileId : null,
              expression: item.title,
              weakness: fromList ? item.weakness : null,
            },
      label: !fromList
        ? "Worth noticing"
        : item.kind === "shadow"
          ? "Pronunciation"
          : (WEAKNESS_NAMES[item.weakness] ?? "Practice next"),
      zh: text.rowZh || null,
    }
  }

  const rotation = nextRotation(
    data.nextShown,
    wanted.map(entry => entry.day),
  )
  const days = await mapLimit(
    [...wanted].sort((a, b) => (a.day < b.day ? -1 : 1)),
    1,
    async ({ day, why }) => {
      const summary = summariseDay(day, data.activity)
      const counts = dayCounts(summary)
      if (isEmptyDay(summary))
        return { day, why, counts, write: true, failed: false, problems: [], body: dayBody({ day, summary }) }
      const keys = new Set([
        ...summary.review.missedFirst.map(row => senseKey(row.lemmaKey, row.senseNo)),
        ...summary.saved.map(row => senseKey(row.lemmaKey, row.senseNo)),
        ...[...summary.asked, ...summary.explained].flatMap(row => lineKeys(data.units, row.slug, row.sentenceText)),
      ])
      const met = {
        missed: new Set([
          ...summary.review.missedFirst.map(row => senseKey(row.lemmaKey, row.senseNo)),
          ...(summary.practice.byKey ?? []).filter(row => row.wrong > 0).map(row => row.key),
        ]),
        dark: new Set(
          summary.shadowed.words.filter(entry => entry.kind !== "unheard" && entry.still > 0).map(entry => entry.word),
        ),
      }
      const listed = listFor(day)
      const candidates = listed
        ? listCandidates({ list: listed.list, done: listed.done, day: met, recent: rotation.recent(day) })
        : { missed: null, next: null }
      const off = offListChoices({ day: met, list: listed?.list ?? null, titles })
      const dayProfile = data.profile.filter(entry => keys.has(entry.key))
      const picks = dayPicks({
        summary,
        shaky: new Set(dayProfile.filter(entry => entry.problem && entry.problem !== "none").map(entry => entry.key)),
        lineKeysOf: (slug, sentence) => lineKeys(data.units, slug, sentence),
        titles: new Map([...titles, ...summary.saved.map(row => [`${row.lemmaKey}#${row.senseNo}`, row.display])]),
      })
      const message = dayMessage({
        summary,
        episodeName,
        titles,
        profile: dayProfile,
        next: { listMissed: candidates.missed, offChoices: off, listNext: candidates.next },
        picks,
      })
      const problems: string[] = []
      let checked: (ReturnType<typeof checkDay> & { noNext?: boolean }) | null = null
      try {
        checked = checkDay(await ask(`day ${day}`, message), { picks })
        problems.push(...checked.problems)
        if (checked.retryNote) {
          const retry = checkDay(await ask(`day ${day} (retry)`, `${message}\n\n${checked.retryNote}`), { picks })
          problems.push(...retry.problems.map(problem => `retry: ${problem}`))
          if (checked.failed || !retry.failed) checked = retry
        }
      } catch (error) {
        problems.push(`model call failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      const offPicked = () =>
        !checked!.next.offList || candidates.missed || off.some(item => refOf(item) === checked!.next.offList)
      if (checked && !offPicked()) {
        problems.push(`next: ${checked.next.offList} is not among today's choices`)
        try {
          const retry = checkDay(
            await ask(
              `day ${day} (next step)`,
              `${message}\n\nYour last next.off_list, “${checked.next.offList}”, is not in <off_list_choices>. Answer again: off_list one of them exactly as listed, or "" and write about <list_next>.`,
            ),
            { picks },
          )
          if (!retry.failed) checked = { ...checked, next: retry.next }
        } catch (error) {
          problems.push(`next retry failed: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (!offPicked()) {
          problems.push("next: still not among today's choices; no next step")
          checked = { ...checked, next: { textZh: "", offList: "", rowZh: "" }, noNext: true }
        }
      }
      const choice =
        checked && !checked.noNext
          ? chooseNext({ candidates, off, picked: candidates.missed ? "" : checked.next.offList })
          : null
      const body = dayBody({
        day,
        summary,
        lead: checked?.lead ?? null,
        sections: checked?.sections ?? null,
        next: checked ? nextBody(choice, checked.next, listed?.list) : null,
      })
      rotation.mark(day, body.next?.item)
      const bodyProblems = checkDayBody(body)
      problems.push(...bodyProblems)
      const failed = checked === null || checked.failed || bodyProblems.length > 0
      return {
        day,
        why,
        counts,
        write: shouldWriteDay({ why, failed, bodyProblems }),
        failed,
        problems,
        body,
      }
    },
  )
  return { days, tokens, model }
}

const writeDays = async (userId, days) => {
  await sql.transaction(
    days.map(entry =>
      sql.query(
        `insert into mentor_notes (id, user_id, kind, period, status, body, prompt_version)
         values ($1, $2, 'day_summary', $3, 'done', $4::jsonb, $5)
         on conflict (user_id, kind, period) where kind = 'day_summary'
         do update set status = 'done', body = excluded.body, prompt_version = excluded.prompt_version,
           updated_at = now(), seen_at = null`,
        [randomUUID(), userId, entry.day, JSON.stringify(entry.body), DAY_SUMMARY_VERSION],
      ),
    ),
  )
  return days.length
}

const readSnapshot = async (userId: string, week: Week, { rewrite = false } = {}) => {
  const [lastBuild] = await sql.query(
    `select body from mentor_notes where user_id = $1 and kind = 'profile_build' and status = 'done'
     order by period desc limit 1`,
    [userId],
  )
  const lastBody = lastBuild ? json(lastBuild.body) : null
  const previousThrough = text(lastBody?.through ?? null)
  const previousSeen = Array.isArray(lastBody?.units) ? lastBody.units.map(String) : null
  const since = rewrite
    ? week.from
    : new Date(previousThrough ?? dayStartOf(addDayKey(today, -FIRST_RUN_DAYS))).toISOString()
  const earliest = since < week.from ? since : week.from
  const units = unitsQuery([], [userId])

  const [
    unitRows,
    cards,
    attempts,
    practice,
    chats,
    profile,
    links,
    listening,
    lessons,
    overview,
    maxima,
    goal,
    questions,
    shadowRows,
    shadowedLines,
    lastShadow,
    analyses,
  ] = await sql.transaction(
    [
      sql.query(units.text, units.params),
      sql.query(
        `select lemma_key, sense_no, suspended, (card->>'scheduledDays')::float8 as interval_days
         from review_cards where user_id = $1`,
        [userId],
      ),
      sql.query(
        `select id, session_id, kind, lemma_key, sense_no, sentence_text, answer, heard, grade, feedback, applied_at
         from review_attempts
         where user_id = $1 and applied_at is not null
           and (applied_at >= $2 or (session_id >= $3 and session_id <= $4))
         order by applied_at`,
        [userId, earliest, week.start, week.end],
      ),
      sql.query(
        `select a.id, a.question_id, a.answer, a.correct, a.answered_at, l.profile_id, l.body
         from mentor_practice_attempts a join mentor_lessons l on l.id = a.lesson_id
         where a.user_id = $1 and a.answered_at >= $2 order by a.answered_at`,
        [userId, earliest],
      ),
      sql.query(
        `select id, body, created_at from mentor_chat_messages
         where user_id = $1 and role = 'user' and created_at >= $2 order by created_at`,
        [userId, since],
      ),
      sql.query(
        `select id, kind, lemma_key, sense_no, problem, weakness, confused_with, note_zh, members, spoken, evidence,
           created_at
         from learner_profile where user_id = $1 and retired_at is null
           and kind in ('expression', 'pronunciation', 'habit')`,
        [userId],
      ),
      sql.query("select lemma_a, lemma_b, relation from expression_links where user_id = $1", [userId]),
      sql.query(
        "select slug, seconds from episode_listening where user_id = $1 and listened_at >= $2 and listened_at < $3",
        [userId, week.from, week.until],
      ),
      sql.query(
        `select profile_id, body from mentor_lessons
         where user_id = $1 and created_at >= now() - make_interval(days => $2)`,
        [userId, AVOID_DAYS],
      ),
      sql.query("select id from mentor_notes where user_id = $1 and kind = 'mentor_overview' and period = $2 limit 1", [
        userId,
        today,
      ]),
      sql.query(
        `select greatest(
           (select max(applied_at) from review_attempts where user_id = $1),
           (select max(answered_at) from mentor_practice_attempts where user_id = $1),
           (select max(created_at) from mentor_chat_messages where user_id = $1 and role = 'user'),
           (select max(created_at) from mentor_messages where user_id = $1 and role = 'user')
         ) as through`,
        [userId],
      ),
      sql.query(
        "select note_zh from learner_profile where user_id = $1 and kind = 'goal' and retired_at is null limit 1",
        [userId],
      ),
      sql.query(
        `select id, slug, sentence_text, content, created_at from mentor_messages
         where user_id = $1 and role = 'user' and created_at >= $2 order by created_at`,
        [userId, earliest],
      ),
      sql.query(
        `select slug, sentence_text, score, words, created_at,
           case when created_at >= $4 then raw->'NBest'->0->'Words' end as raw_words
         from shadow_attempts
         where user_id = $1 and created_at >= $2 and created_at < $3 order by created_at`,
        [userId, dayBounds(addDayKey(week.start, -7 * SHADOW_WEEKS_BACK)).from, week.until, week.from],
      ),
      sql.query("select distinct slug, sentence_text from shadow_attempts where user_id = $1", [userId]),
      sql.query(
        `select body->'shadow'->'named' as named from mentor_notes
         where user_id = $1 and kind = 'mentor_overview' and status = 'done' and period < $2
         order by period desc limit 1`,
        [userId, today],
      ),
      sql.query(
        `select slug, sentence_text, created_at from sentence_analyses
         where user_id = $1 and status = 'done' and created_at >= $2 order by created_at`,
        [userId, since],
      ),
    ],
    READ_ONLY,
  )
  const lastNamed = json(lastShadow[0]?.named ?? null)

  return {
    since,
    through: maxima[0]?.through ? iso(maxima[0].through) : previousThrough,
    previousSeen,
    units: ownUnits(unitRows, userId),
    cards: cards.map(toCard),
    attempts: attempts.map(row => ({
      id: String(row.id),
      sessionId: String(row.session_id),
      kind: String(row.kind),
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      sentenceText: String(row.sentence_text),
      answer: text(row.answer),
      heard: text(row.heard),
      grade: row.grade === null ? null : Number(row.grade),
      feedback: json(row.feedback),
      appliedAt: iso(row.applied_at),
    })),
    practice: practice.map(row => ({
      id: String(row.id),
      questionId: String(row.question_id),
      answer: json(row.answer),
      correct: Boolean(row.correct),
      answeredAt: iso(row.answered_at),
      profileId: String(row.profile_id),
      body: json(row.body),
    })),
    chats: chats.map(row => ({ id: String(row.id), text: text(json(row.body)?.text), createdAt: iso(row.created_at) })),
    profile: profile.map(row => {
      const members = Array.isArray(json(row.members)) ? json(row.members) : []
      return {
        id: String(row.id),
        kind: String(row.kind),
        lemmaKey: text(row.lemma_key),
        senseNo: row.sense_no === null ? null : Number(row.sense_no),
        problem: text(row.problem),
        weakness: text(row.weakness),
        confusedWith: text(row.confused_with),
        noteZh: String(row.note_zh),
        members,
        word: text(members[0]?.word ?? null),
        sound: text(members[0]?.sound ?? null),
        spoken: row.spoken === null ? null : Boolean(row.spoken),
        evidence: Array.isArray(json(row.evidence)) ? json(row.evidence) : [],
        createdAt: iso(row.created_at),
      }
    }),
    analyses: analyses.map(row => ({
      slug: String(row.slug),
      sentenceText: String(row.sentence_text),
      createdAt: iso(row.created_at),
    })),
    links: links.map(row => ({
      lemmaA: String(row.lemma_a),
      lemmaB: String(row.lemma_b),
      relation: String(row.relation),
    })),
    listening: listening.map(row => ({ slug: String(row.slug), seconds: Number(row.seconds) })),
    usedStems: lessons.map(row => ({ profileId: String(row.profile_id), body: json(row.body) })),
    overviewId: overview[0] ? String(overview[0].id) : null,
    goal: goal[0] ? String(goal[0].note_zh) : null,
    questions: questions
      .map(row => ({
        id: String(row.id),
        slug: String(row.slug),
        sentenceText: String(row.sentence_text),
        question: text(row.content),
        createdAt: iso(row.created_at),
      }))
      .filter(row => row.question),
    shadowRows: shadowRows.map(toShadowRow),
    shadowedLines: new Set(shadowedLines.map(row => lineKey(String(row.slug), String(row.sentence_text)))),
    shadowNamed: Array.isArray(lastNamed) ? lastNamed.filter(word => typeof word === "string") : [],
  }
}

const quote = value => `“${value}”`
const lineId = (slug, sentence) => createHash("sha1").update(`${slug}\u0000${sentence}`).digest("hex").slice(0, 12)

const describeAttempt = (attempt, label) => {
  const grade = GRADES[attempt.grade] ?? "ungraded"
  if (attempt.kind === "translate") {
    const feedback = attempt.feedback ?? {}
    const issues = Array.isArray(feedback.issues) ? feedback.issues.map(issue => issue.why_zh).join("；") : ""
    return (
      `review (translate) ${label} in ${quote(attempt.sentenceText)}: wrote ${quote(attempt.answer ?? "")}, ${grade}` +
      (feedback.comment_zh ? `; mentor: ${feedback.comment_zh}` : "") +
      (issues ? `; issues: ${issues}` : "")
    )
  }
  if (attempt.kind === "cloze")
    return `review (fill in) ${label} in ${quote(attempt.sentenceText)}: typed ${quote(attempt.answer ?? "")}, ${grade}`
  return `review (listen) ${label} in ${quote(attempt.sentenceText)}: heard ${attempt.heard ?? "?"}, ${grade}`
}

const describePractice = (row, label) => {
  const question = (row.body?.questions ?? []).find(item => item.id === row.questionId)
  if (!question) return null
  const options = Array.isArray(question.options) ? question.options : null
  const given = options && Number.isInteger(row.answer?.choice) ? options[row.answer.choice] : (row.answer?.text ?? "")
  const right = options ? options[question.answer] : question.span
  const type = answeredType(question.type, row.answer)
  return (
    `practice on ${label}: ${type} question on ${quote(question.sentence)}, answered ${quote(given)} — ` +
    (row.correct ? "right" : `wrong (right: ${quote(right)})`)
  )
}

const planWeek = async (
  userId: string,
  week: Week,
  { rewrite = false, overviewId = null }: { rewrite?: boolean; overviewId?: string | null } = {},
) => {
  const snapshot = await readSnapshot(userId, week, { rewrite })
  const inWeek = day => day >= week.start && day <= week.end
  const log: string[] = []
  const say = (line: string) => {
    log.push(line)
    console.log(`  ${line}`)
  }
  let tokens = NO_TOKENS
  let model = null as string | null
  const ask = async (label: string, message: string, options: ClaudeOptions) => {
    const reply = await runClaude(message, { timeoutMs: MODEL_TIMEOUT_MS, ...options })
    tokens = addTokens(tokens, reply.tokens)
    model = reply.model ?? model
    say(`${label}: ${formatTokens(reply.tokens)}`)
    if (!reply.structured) throw new Error(`${label}: no structured answer`)
    return reply.structured
  }

  const units = snapshot.units
  const savedKeys = new Map<string, { key: string; display: string; senseZh: string | null; slugs: Set<string> }>()
  for (const unit of units) {
    const key = senseKey(unit.lemmaKey, unit.senseNo)
    const entry = savedKeys.get(key) ?? { key, display: unit.display, senseZh: unit.senseZh, slugs: new Set() }
    entry.slugs.add(unit.slug)
    savedKeys.set(key, entry)
  }
  const labelOf = (lemmaKey, senseNo) => {
    const key = senseKey(lemmaKey, senseNo)
    return `${key} ${quote(savedKeys.get(key)?.display ?? lemmaKey)}`
  }
  const isSaved = (lemmaKey, senseNo) => savedKeys.has(senseKey(lemmaKey, senseNo))
  const profileById = new Map(snapshot.profile.map(entry => [entry.id, entry]))
  const profileLabel = profileId => {
    const entry = profileById.get(profileId)
    if (!entry || entry.kind !== "expression") return "an item no longer listed"
    return labelOf(entry.lemmaKey, entry.senseNo)
  }
  const profileKeys = profileId => {
    const entry = profileById.get(profileId)
    return entry?.kind === "expression" ? [senseKey(entry.lemmaKey, entry.senseNo)] : []
  }

  const known = new Set(snapshot.profile.flatMap(entry => entry.evidence.map(item => item.id)))
  const sinceMs = Date.parse(snapshot.since)
  const untilMs = Date.parse(week.until)
  const after = rewrite ? at => Date.parse(at) >= sinceMs && Date.parse(at) < untilMs : at => Date.parse(at) > sinceMs
  const seenBefore = new Set(
    snapshot.previousSeen ?? units.filter(unit => Date.parse(unit.createdAt) <= sinceMs).map(unit => unit.id),
  )
  const shadowDays = new Map<string, ShadowRow[]>()
  for (const row of snapshot.shadowRows) {
    if (!after(row.at)) continue
    const key = `${row.day}\u0000${lineKey(row.slug, row.sentence)}`
    shadowDays.set(key, [...(shadowDays.get(key) ?? []), row])
  }
  const pending = [
    ...snapshot.attempts
      .filter(attempt => after(attempt.appliedAt) && isSaved(attempt.lemmaKey, attempt.senseNo))
      .map(attempt => ({
        id: `r:${attempt.id}`,
        day: attempt.sessionId,
        at: attempt.appliedAt,
        keys: [senseKey(attempt.lemmaKey, attempt.senseNo)],
        right: attempt.grade !== null && attempt.grade >= 2,
        text: describeAttempt(attempt, labelOf(attempt.lemmaKey, attempt.senseNo)),
      })),
    ...snapshot.practice
      .filter(row => after(row.answeredAt))
      .flatMap(row => {
        const described = describePractice(row, profileLabel(row.profileId))
        return described
          ? [
              {
                id: `p:${row.id}`,
                day: dayKey(new Date(row.answeredAt)),
                at: row.answeredAt,
                keys: profileKeys(row.profileId),
                right: row.correct,
                text: described,
              },
            ]
          : []
      }),
    ...snapshot.chats
      .filter(chat => chat.text && after(chat.createdAt))
      .map(chat => ({
        id: `c:${chat.id}`,
        day: dayKey(new Date(chat.createdAt)),
        at: chat.createdAt,
        keys: [],
        text: `asked the mentor: ${quote(chat.text)}`,
      })),
    ...snapshot.questions
      .filter(row => after(row.createdAt))
      .map(row => ({
        id: `m:${row.id}`,
        day: dayKey(new Date(row.createdAt)),
        at: row.createdAt,
        keys: lineKeys(units, row.slug, row.sentenceText),
        text: questionFact({
          question: row.question,
          sentenceText: row.sentenceText,
          episode: episodeName.get(row.slug) ?? row.slug,
          keys: lineKeys(units, row.slug, row.sentenceText),
        }),
      })),
    ...units
      .filter(unit => !seenBefore.has(unit.id))
      .map(unit => ({
        id: `u:${unit.id}`,
        unitId: unit.id,
        day: dayKey(new Date(unit.createdAt)),
        at: unit.createdAt,
        keys: [senseKey(unit.lemmaKey, unit.senseNo)],
        text: `saved ${labelOf(unit.lemmaKey, unit.senseNo)} from 《${episodeName.get(unit.slug) ?? unit.slug}》: ${quote(unit.sentenceText)}`,
      })),
    ...snapshot.analyses
      .filter(row => after(row.createdAt))
      .map(row => ({
        id: `a:${lineId(row.slug, row.sentenceText)}`,
        day: dayKey(new Date(row.createdAt)),
        at: row.createdAt,
        keys: lineKeys(units, row.slug, row.sentenceText),
        text: analysisFact({
          sentenceText: row.sentenceText,
          episode: episodeName.get(row.slug) ?? row.slug,
          keys: lineKeys(units, row.slug, row.sentenceText),
        }),
      })),
    ...[...shadowDays.values()].map(takes => {
      const first = takes[0]
      return {
        id: `s:${first.day}:${lineId(first.slug, first.sentence)}`,
        day: first.day,
        at: takes.at(-1)!.at,
        keys: [],
        right: darkOf(takes.at(-1)!).every(entry => entry === null),
        text: shadowFact({ episode: episodeName.get(first.slug) ?? first.slug, sentence: first.sentence, takes }),
      }
    }),
  ]
    .filter(fact => rewrite || !known.has(fact.id))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const consumed = pending.slice(0, FACTS_MAX * FACT_BATCHES_MAX)
  const truncated = pending.length > consumed.length
  const serverTimes = consumed.filter(fact => !fact.unitId).map(fact => Date.parse(fact.at))
  const through = truncated
    ? serverTimes.length
      ? new Date(Math.max(...serverTimes)).toISOString()
      : snapshot.since
    : snapshot.through
  const seenUnits = truncated
    ? [...new Set([...seenBefore, ...consumed.filter(fact => fact.unitId).map(fact => fact.unitId)])]
    : units.map(unit => unit.id)
  if (truncated)
    say(`${pending.length} new facts; reading the oldest ${consumed.length}, the rest at the next weekly run`)
  say(`${units.length} saved expressions, ${consumed.length} new facts since ${snapshot.since}`)

  const goal = snapshot.goal
  const tiers = liveTiers(snapshot.cards, units)
  const misses = recentMisses(snapshot.attempts, week)
  const profileViewOf = entries =>
    entries
      .filter(entry => entry.kind !== "expression" || isSaved(entry.lemmaKey, entry.senseNo))
      .map(entry =>
        entry.kind === "expression" ? { ...entry, key: senseKey(entry.lemmaKey, entry.senseNo) } : { ...entry },
      )
  const wrongAnswersOf = (lemmaKey, senseNo) =>
    snapshot.attempts
      .filter(
        attempt =>
          attempt.lemmaKey === lemmaKey &&
          attempt.senseNo === senseNo &&
          attempt.kind === "translate" &&
          attempt.grade === 1 &&
          attempt.answer,
      )
      .slice(-WRONG_ANSWERS_SHOWN)
      .map(attempt => `wrote ${quote(attempt.answer)} for ${quote(attempt.sentenceText)}`)
  const missEvidence = key =>
    snapshot.attempts
      .filter(
        attempt =>
          attempt.grade === 1 && senseKey(attempt.lemmaKey, attempt.senseNo) === key && inWeek(attempt.sessionId),
      )
      .map(attempt => ({ id: `r:${attempt.id}`, day: attempt.sessionId }))

  const profileWrites = new Map<string, ProfileRow>()
  const nextProfile = new Map<string, ProfileRow>(snapshot.profile.map(entry => [entry.id, { ...entry }]))
  const expressionIds = new Map(
    snapshot.profile
      .filter(entry => entry.kind === "expression")
      .map(entry => [senseKey(entry.lemmaKey, entry.senseNo), entry.id]),
  )
  const toTag = mustTag({ profile: snapshot.profile, misses, saved: savedKeys })
  if (toTag.length) say(`${toTag.length} expression(s) to give a weakness`)
  const tagLine = key => {
    const id = expressionIds.get(key)
    const entry = id === undefined ? undefined : nextProfile.get(id)
    const { lemmaKey, senseNo } = parseSenseKey(key)!
    const missed = misses.get(cardKey(lemmaKey, senseNo)) ?? []
    return [
      quote(savedKeys.get(key)?.display ?? lemmaKey),
      ...(entry?.problem ? [`problem: ${entry.problem} · ${entry.noteZh}`] : []),
      ...(entry && !entry.problem ? ["marked mastered before"] : []),
      ...(missed.length ? [`missed in review on ${missed.join(", ")}`] : []),
      ...wrongAnswersOf(lemmaKey, senseNo),
    ].join(" · ")
  }
  const written: {
    expressions: (ProfileExpression & { id: string })[]
    sounds: (ProfileOther & { id: string })[]
    habits: (ProfileOther & { id: string })[]
  } = { expressions: [], sounds: [], habits: [] }
  const profileAnswers: { batch: number; answer: unknown }[] = []
  const batches = Math.max(Math.ceil(consumed.length / FACTS_MAX), toTag.length ? 1 : 0)
  for (let batch = 0; batch < batches; batch++) {
    const facts = consumed.slice(batch * FACTS_MAX, (batch + 1) * FACTS_MAX)
    const tagging = batch === batches - 1 ? toTag : []
    const ofKind = kind =>
      new Map([...nextProfile.values()].filter(entry => entry.kind === kind).map(entry => [entry.id, entry]))
    const sounds = ofKind("pronunciation")
    const habits = ofKind("habit")
    const answer = await ask(
      batches > 1 ? `profile ${batch + 1}/${batches}` : "profile",
      profileMessage({
        today,
        goal,
        saved: [...savedKeys.values()].map(entry => ({ ...entry, episodes: entry.slugs.size })),
        profile: profileViewOf([...nextProfile.values()]),
        facts,
        mustTag: tagging.map(key => ({ key, text: tagLine(key) })),
      }),
      {
        systemPrompt: PROFILE_SYSTEM,
        jsonSchema: profileSchema({ soundIds: sounds.keys(), habitIds: habits.keys() }),
      },
    )
    const checked = checkProfile(answer, {
      saved: savedKeys,
      facts: new Map(facts.map(fact => [fact.id, fact])),
      mustTag: new Set(tagging),
      sounds,
      habits,
    })
    for (const problem of checked.problems) say(`profile: ${problem}`)
    if (checked.problems.length) profileAnswers.push({ batch: batch + 1, answer })
    for (const entry of checked.expressions) {
      if (rewrite && !tagging.includes(entry.key)) continue
      const id = expressionIds.get(entry.key) ?? randomUUID()
      expressionIds.set(entry.key, id)
      const old = nextProfile.get(id)
      const evidence = mergeEvidence(
        old?.evidence ?? [],
        entry.evidence.length || old ? entry.evidence : missEvidence(entry.key),
      )
      const row =
        rewrite && old
          ? {
              ...old,
              existing: true,
              problem: old.problem ?? entry.problem,
              weakness: entry.weakness,
              confusedWith: entry.confusedWith,
            }
          : {
              id,
              kind: "expression",
              existing: Boolean(old),
              lemmaKey: entry.lemmaKey,
              senseNo: entry.senseNo,
              problem: entry.problem,
              weakness: entry.weakness,
              confusedWith: entry.confusedWith,
              noteZh: entry.noteZh,
              members: [],
              spoken: entry.spoken,
              evidence,
              createdAt: old?.createdAt ?? null,
            }
      nextProfile.set(id, row)
      profileWrites.set(id, row)
      written.expressions.push({ ...entry, id })
    }
    for (const [kind, entries, into] of [
      ["pronunciation", checked.sounds, written.sounds],
      ["habit", checked.habits, written.habits],
    ] as [string, ProfileOther[], (ProfileOther & { id: string })[]][])
      for (const entry of entries) {
        const id = entry.id ?? randomUUID()
        const old = nextProfile.get(id)
        const row = {
          id,
          kind,
          lemmaKey: null,
          senseNo: null,
          problem: null,
          weakness: null,
          confusedWith: null,
          noteZh: entry.noteZh,
          members: kind === "pronunciation" ? [{ word: entry.word, sound: entry.sound }] : [],
          word: entry.word ?? null,
          sound: entry.sound ?? null,
          spoken: null,
          evidence: mergeEvidence(old?.evidence ?? [], entry.evidence),
          createdAt: old?.createdAt ?? null,
        }
        nextProfile.set(id, row)
        profileWrites.set(id, row)
        into.push({ ...entry, id })
      }
  }
  const weekFacts = new Map(consumed.filter(fact => inWeek(fact.day)).map(fact => [fact.id, fact]))
  const changed = rewrite
    ? changedFromEvidence({
        profile: [...nextProfile.values()],
        week,
        facts: new Map(consumed.map(fact => [fact.id, fact])),
      })
    : changedThisWeek({ written, facts: weekFacts, profile: [...nextProfile.values()] })
  say(`changed this week: ${changed.length} entr${changed.length === 1 ? "y" : "ies"}`)

  const names = new Map(units.map(unit => [cardKey(unit.lemmaKey, unit.senseNo), unit.display]))
  const ranked = rankPractise({
    profile: [...nextProfile.values()],
    misses,
    tiers,
    units,
    links: snapshot.links,
    names,
    max: Infinity,
  })

  const unitsOf = (lemmaKey: string, senseNo?: number) =>
    units.filter(unit => unit.lemmaKey === lemmaKey && (senseNo === undefined || unit.senseNo === senseNo))
  const sensesOf = lemmaKey => {
    const bySense = new Map<number, (typeof units)[number]>()
    for (const unit of unitsOf(lemmaKey))
      if (unit.senseZh && !bySense.has(unit.senseNo)) bySense.set(unit.senseNo, unit)
    return [...bySense.values()]
      .sort((a, b) => a.senseNo - b.senseNo)
      .map(unit => ({ id: `S${unit.senseNo}`, senseNo: unit.senseNo, zh: unit.senseZh }))
  }
  const ownLines = new Set(units.map(unit => lineKey(unit.slug, unit.sentenceText)))
  const built = ranked.map(entry => {
    const profileEntry = nextProfile.get(entry.profileId)
    const asked = snapshot.usedStems
      .filter(row => row.profileId === entry.profileId)
      .flatMap(row => (Array.isArray(row.body?.questions) ? row.body.questions : []))
    const avoid = [...new Set(asked.map(question => question.sentence))]
    const avoidKeys = new Set(asked.map(question => lineKey(question.slug, question.sentence)))
    const sentences: PracticeSentence[] = []
    const taken = () => new Set([...ownLines, ...avoidKeys, ...sentences.map(s => lineKey(s.slug, s.text))])
    const forms = formsOf(units, entry.lemmaKey, entry.senseNo)
    const senses = sensesOf(entry.lemmaKey)
    const distinct = entry.weakness === "context" || entry.weakness === "not_remembered"
    for (const hit of findSentences(libraryLines, forms, {
      exclude: taken(),
      limit: SENTENCES_PER_EXPRESSION,
      distinct,
    }))
      sentences.push({ ...hit, senses, savedSense: null })
    const own = unitsOf(entry.lemmaKey, entry.senseNo).find(
      unit => !avoidKeys.has(lineKey(unit.slug, unit.sentenceText)),
    )
    if (own && !(distinct && sentences.some(sentence => sentence.slug === own.slug))) {
      const span =
        own.selectedText && spanIndex(own.sentenceText, own.selectedText) !== -1
          ? own.selectedText
          : forms.map(form => locateForm(own.sentenceText, form)).find(Boolean)
      const savedSense = senses.find(sense => sense.senseNo === entry.senseNo) ?? null
      if (span) sentences.push({ slug: own.slug, text: own.sentenceText, span, senses, savedSense })
    }
    const confusedWith = entry.weakness === "confusion" ? entry.confusedWith : null
    const contrastLines = confusedWith
      ? findSentences(libraryLines, [confusedWith], { exclude: taken(), limit: CONTRAST_LINES })
      : []
    for (const hit of contrastLines) sentences.push({ ...hit, senses: [], savedSense: null, contrast: true })
    const withIds = sentences.map((sentence, at) => ({
      ...sentence,
      id: `Q${at + 1}`,
      episode: episodeName.get(sentence.slug) ?? sentence.slug,
    }))

    const wrongAnswers = wrongAnswersOf(entry.lemmaKey, entry.senseNo)
    const trouble = [
      ...(profileEntry?.problem ? [`${profileEntry.problem} — ${profileEntry.noteZh}`] : []),
      ...wrongAnswers,
      ...(entry.missedOn?.length ? [`missed in review on ${entry.missedOn.join(", ")}`] : []),
    ]
    return {
      entry,
      label: labelOf(entry.lemmaKey, entry.senseNo),
      display: savedKeys.get(senseKey(entry.lemmaKey, entry.senseNo))?.display ?? entry.lemmaKey,
      weakness: entry.weakness,
      confusedWith,
      contrastLines: contrastLines.length,
      episodes: new Set(withIds.filter(sentence => !sentence.contrast).map(sentence => sentence.slug)).size,
      noteZh: profileEntry?.noteZh ?? null,
      needsMisread: profileEntry?.problem === "misread" || wrongAnswers.length > 0,
      trouble,
      sentences: withIds,
      avoid,
    }
  })
  const items = built
    .filter(item => item.sentences.length >= QUESTIONS_MIN)
    .slice(0, PRACTISE_MAX + 2)
    .map((item, index) => ({ ...item, id: `I${index + 1}` }))
  say(
    `practise next: ${items.length} of ${ranked.length} ranked item(s)` +
      (built.length > items.length
        ? `, ${built.filter(item => item.sentences.length < QUESTIONS_MIN).length} with too few lines to ask on`
        : ""),
  )

  const lessons: Lesson[] = []
  const practise: PractiseEntry[] = []
  const sentenceIds = items.flatMap(item => item.sentences.map(sentence => sentence.id))
  let answer: { items?: { id: string; questions: unknown }[] } | null = null
  if (items.length > 0 && sentenceIds.length === 0) say("lessons: no sentence to ask on; none today")
  else if (items.length > 0) {
    try {
      answer = (await ask("lessons", lessonMessage({ today, goal, items }), {
        systemPrompt: LESSON_SYSTEM,
        jsonSchema: lessonSchema(sentenceIds),
      })) as { items?: { id: string; questions: unknown }[] }
    } catch (error) {
      say(`no lessons today — ${(error as Error).message}`)
    }
  }
  if (answer) {
    const byId = new Map((answer.items ?? []).map(item => [item.id, item]))
    for (const item of items) {
      if (lessons.length >= PRACTISE_MAX) break
      const raw = byId.get(item.id)
      if (!raw) {
        say(`${item.id} (${item.label}): no answer; left out`)
        continue
      }
      const { questions, sources, problems } = assembleQuestions(raw.questions, {
        sentences: new Map(item.sentences.map(sentence => [sentence.id, sentence])),
        needsMisread: item.needsMisread,
        display: item.display,
        confusedWith: item.confusedWith,
      })
      for (const problem of problems) say(`${item.id} (${item.label}): ${problem}`)
      if (questions.length < QUESTIONS_MIN) {
        say(`${item.id} (${item.label}): only ${questions.length} usable question(s); left out`)
        continue
      }
      const misfit = fitsWeakness(
        questions.map((question, i) => ({ ...question, sources: sources[i] })),
        { weakness: item.weakness, contrastLines: item.contrastLines, episodes: item.episodes },
      )
      if (misfit) {
        say(`${item.id} (${item.label}): ${misfit}; left out`)
        continue
      }
      if (item.weakness === "context" && item.episodes < CONTEXT_EPISODES)
        say(`${item.id} (${item.label}): the library has lines from ${item.episodes} episode(s) only`)
      const profileId = item.entry.profileId
      lessons.push({
        profileId,
        body: {
          whyZh: null,
          examples: [],
          intro: { expression: item.display, weakness: item.weakness, noteZh: item.noteZh },
          questions,
        },
      })
      practise.push({
        profileId,
        kind: "expression",
        lemmaKey: item.entry.lemmaKey,
        senseNo: item.entry.senseNo,
        weakness: item.weakness,
        confusedWith: item.confusedWith,
        reasons: item.entry.reasons,
      })
    }
  }

  const practiceMissing = items.length > 0 && practise.length === 0
  if (practiceMissing)
    say("no practice came out of the lessons; the week's overview is not written, so the last one stays")

  const minutesBySlug = new Map<string, number>()
  for (const row of snapshot.listening) minutesBySlug.set(row.slug, (minutesBySlug.get(row.slug) ?? 0) + row.seconds)
  const shadowWeek = weekShadow({ rows: snapshot.shadowRows, week, named: snapshot.shadowNamed })
  const shadowChoices = shadowCandidates({
    digest: shadowWeek.now,
    rows: snapshot.shadowRows.filter(row => inWeek(row.day)),
    library: shadowLibrary(),
    shadowed: snapshot.shadowedLines,
    translationOf,
  })
  const shadow = {
    candidates: shadowChoices,
    words: new Set([...shadowWeek.now.words, ...shadowWeek.before].map(entry => entry.word)),
  }
  if (shadowWeek.now.takes > 0)
    say(
      `shadowing: ${shadowWeek.now.lines} lines, ${shadowWeek.now.words.length} words not read well, ` +
        `${shadowChoices.length} to choose from`,
    )
  const titleOf = entry =>
    entry.kind === "expression"
      ? (savedKeys.get(entry.ref)?.display ?? parseSenseKey(entry.ref)?.lemmaKey ?? entry.ref)
      : entry.kind === "sound"
        ? entry.ref
        : null
  const changedRows = changed
    .filter(entry => entry.kind !== "expression" || savedKeys.has(entry.ref))
    .map(entry => ({ ...entry, title: titleOf(entry) }))
  const practiseRows = practise.map(row => {
    const ref = senseKey(row.lemmaKey, row.senseNo)
    return {
      ref,
      title: savedKeys.get(ref)?.display ?? row.lemmaKey,
      weakness: row.weakness,
      noteZh: nextProfile.get(row.profileId)?.noteZh ?? "",
    }
  })
  const summaryInput = {
    today,
    week,
    changed: changedRows,
    saves: units
      .filter(unit => inWeek(dayKey(new Date(unit.createdAt))))
      .map(unit => ({
        key: senseKey(unit.lemmaKey, unit.senseNo),
        display: unit.display,
        episode: episodeName.get(unit.slug) ?? unit.slug,
      })),
    listened: [...minutesBySlug].filter(([, seconds]) => seconds >= 60).map(([slug]) => episodeName.get(slug) ?? slug),
    practise: practiseRows,
    shadowing: shadowWeek.now,
    shadowingBefore: shadowWeek.before,
    shadowCandidates: shadowChoices.map(entry => entry.word),
  }
  const summaryCheck = { changed: changedRows, shadow }
  let checkedSummary: ReturnType<typeof checkSummary> | null = null
  if (!practiceMissing) {
    checkedSummary = checkSummary(
      await ask("summary", summaryMessage(summaryInput), { systemPrompt: SUMMARY_SYSTEM, jsonSchema: SUMMARY_SCHEMA }),
      summaryCheck,
    )
    for (const problem of checkedSummary.problems) say(problem)
  }
  if (checkedSummary?.failed.length) {
    const retry = checkSummary(
      await ask("summary (retry)", `${summaryMessage(summaryInput)}\n\n${checkedSummary.retryNote}`, {
        systemPrompt: SUMMARY_SYSTEM,
        jsonSchema: SUMMARY_SCHEMA,
      }),
      summaryCheck,
    )
    for (const problem of retry.problems) say(`retry: ${problem}`)
    const sections = { ...checkedSummary.sections }
    for (const name of checkedSummary.failed) sections[name] = retry.sections[name]
    const still = Object.keys(sections).filter(name => sections[name] === null)
    if (still.length) say(`summary: not written after the retry: ${still.join(", ")}`)
    checkedSummary = {
      ...checkedSummary,
      sections,
      shadowWords: checkedSummary.shadowWords.length ? checkedSummary.shadowWords : retry.shadowWords,
    }
  }

  const planOverviewId = overviewId ?? snapshot.overviewId ?? randomUUID()
  return {
    version: DAILY_VERSION,
    userId,
    today,
    model,
    tokens,
    through,
    seenUnits,
    rewrite,
    overviewId: planOverviewId,
    overview: checkedSummary && {
      version: OVERVIEW_VERSION,
      summary: null,
      review: checkedSummary.sections,
      practise,
      week: { start: week.start, end: week.end },
      shadow: shadowOverview({ ...checkedSummary, summary: checkedSummary.sections.patterns }, shadowChoices),
    },
    lessons: lessons.map(lesson => ({ id: randomUUID(), ...lesson })),
    profileWrites: [...profileWrites.values()],
    profileBatches: batches,
    profileAnswers,
    tiers: [...tiers].map(([key, tier]) => {
      const at = key.lastIndexOf("\u0000")
      return { lemmaKey: key.slice(0, at), senseNo: Number(key.slice(at + 1)), tier }
    }),
    savedKeys: [...savedKeys.keys()],
    log,
  }
}

const validatePlan = (plan: WeekPlan) => {
  const problems: string[] = []
  const saved = new Set(plan.savedKeys)
  const profileIds = new Set(plan.knownProfileIds)
  for (const row of plan.profileWrites) {
    profileIds.add(row.id)
    if (row.kind === "expression" && !saved.has(senseKey(row.lemmaKey, row.senseNo)))
      problems.push(`profile ${row.id} is about an expression no longer saved`)
    if (row.kind === "pronunciation" && !(row.word && row.sound)) problems.push(`sound ${row.id} has no word or sound`)
    if (!row.noteZh) problems.push(`profile ${row.id} has an empty note`)
  }
  if (plan.profileWrites.length > PROFILE_WRITES_MAX * Math.max(1, plan.profileBatches))
    problems.push(`${plan.profileWrites.length} profile writes from ${plan.profileBatches} batch(es)`)
  if (plan.lessons.length > PRACTISE_MAX) problems.push(`${plan.lessons.length} lessons`)
  if ((plan.overview?.practise.length ?? 0) !== plan.lessons.length) problems.push("practise list and lessons disagree")
  for (const lesson of plan.lessons) {
    if (!profileIds.has(lesson.profileId)) problems.push(`lesson for unknown profile entry ${lesson.profileId}`)
    if (lesson.body.questions.length < QUESTIONS_MIN) problems.push(`lesson ${lesson.id} has too few questions`)
    for (const question of lesson.body.questions) {
      const problem = checkQuestion(question)
      if (problem) problems.push(`lesson ${lesson.id} ${question.id}: ${problem}`)
    }
  }
  for (const entry of plan.overview?.practise ?? [])
    if (entry.kind === "expression" && !saved.has(senseKey(entry.lemmaKey, entry.senseNo)))
      problems.push(`practise lists ${entry.lemmaKey} which is no longer saved`)
  const shadowWords = plan.overview?.shadow?.words ?? []
  if (shadowWords.length > SHADOW_WORDS_MAX) problems.push(`${shadowWords.length} shadow words`)
  const inLibrary = new Set(shadowLibrary().map(line => lineKey(line.slug, line.text)))
  for (const entry of shadowWords) {
    if (entry.lines.length === 0 || entry.lines.length > SHADOW_LINES_MAX)
      problems.push(`shadow word ${entry.word} has ${entry.lines.length} lines`)
    if (entry.lines.some(line => !inLibrary.has(lineKey(line.slug, line.sentence))))
      problems.push(`shadow word ${entry.word} has a line the library no longer has`)
  }
  return problems
}

const writePlan = async (plan: WeekPlan) => {
  const v = DAILY_VERSION
  const queries = [
    ...plan.profileWrites.map(row =>
      row.kind === "expression"
        ? sql.query(
            `insert into learner_profile
               (id, user_id, kind, lemma_key, sense_no, problem, weakness, confused_with, note_zh, spoken, evidence,
                prompt_version, model)
             values ($1, $2, 'expression', $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
             on conflict (user_id, lemma_key, sense_no) where kind = 'expression'
             do update set problem = excluded.problem, weakness = excluded.weakness,
               confused_with = excluded.confused_with, note_zh = excluded.note_zh, spoken = excluded.spoken,
               evidence = excluded.evidence, prompt_version = excluded.prompt_version, model = excluded.model,
               updated_at = now()`,
            [
              row.id,
              plan.userId,
              row.lemmaKey,
              row.senseNo,
              row.problem,
              row.weakness ?? null,
              row.confusedWith ?? null,
              row.noteZh,
              row.spoken,
              JSON.stringify(row.evidence),
              v,
              plan.model,
            ],
          )
        : sql.query(
            `insert into learner_profile (id, user_id, kind, note_zh, members, evidence, prompt_version, model)
             values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
             on conflict (id) do update set note_zh = excluded.note_zh, members = excluded.members,
               evidence = excluded.evidence, prompt_version = excluded.prompt_version, model = excluded.model,
               updated_at = now()
             where learner_profile.user_id = excluded.user_id and learner_profile.kind = excluded.kind`,
            [
              row.id,
              plan.userId,
              row.kind,
              row.noteZh,
              JSON.stringify(row.members),
              JSON.stringify(row.evidence),
              v,
              plan.model,
            ],
          ),
    ),
    ...(plan.overview
      ? [
          sql.query(
            `insert into mentor_notes (id, user_id, kind, period, status, body, prompt_version)
             values ($1, $2, 'mentor_overview', $3, 'done', $4::jsonb, $5)
             on conflict (user_id, kind, period) where kind = 'mentor_overview'
             do update set status = 'done', body = excluded.body, prompt_version = excluded.prompt_version,
               updated_at = now(), seen_at = null`,
            [plan.overviewId, plan.userId, plan.today, JSON.stringify(plan.overview), v],
          ),
        ]
      : []),
    ...plan.lessons.map(lesson =>
      sql.query(
        `insert into mentor_lessons (id, user_id, overview_id, profile_id, body, prompt_version, model)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7)
         on conflict (overview_id, profile_id) do update set body = excluded.body,
           prompt_version = excluded.prompt_version, model = excluded.model
         where not exists (select 1 from mentor_practice_attempts where lesson_id = mentor_lessons.id)`,
        [lesson.id, plan.userId, plan.overviewId, lesson.profileId, JSON.stringify(lesson.body), v, plan.model],
      ),
    ),
    sql.query(
      `insert into mentor_notes (id, user_id, kind, period, status, body, prompt_version)
       values ($1, $2, 'profile_build', $3, 'done', $4::jsonb, $5)
       on conflict (user_id, kind, period) where kind = 'profile_build'
       do update set status = 'done', body = excluded.body, prompt_version = excluded.prompt_version, updated_at = now()`,
      [
        randomUUID(),
        plan.userId,
        plan.today,
        JSON.stringify({ through: plan.through, units: plan.seenUnits, tiers: plan.tiers }),
        v,
      ],
    ),
  ]
  await sql.transaction(queries)
  return queries.length
}

const readStoredLinks = async userId =>
  (
    await sql.query(
      "select lemma_a, lemma_b, relation, rank_for_a, rank_for_b from expression_links where user_id = $1",
      [userId],
    )
  ).map(row => ({
    a: String(row.lemma_a),
    b: String(row.lemma_b),
    relation: String(row.relation),
    rankForA: row.rank_for_a === null ? null : Number(row.rank_for_a),
    rankForB: row.rank_for_b === null ? null : Number(row.rank_for_b),
  }))

const linkUser = async userId => {
  const { text: unitsText, params } = unitsQuery([], [userId])
  const [rows, checked] = await sql.transaction(
    [
      sql.query(unitsText, params),
      sql.query("select lemma_key from expression_link_checks where user_id = $1", [userId]),
    ],
    READ_ONLY,
  )
  const lemmas = lemmasOf(rows.filter(row => String(row.user_id) === userId).map(toLinkUnit))
  const anchors = uncheckedLemmas(
    lemmas,
    checked.map(row => String(row.lemma_key)),
    NIGHTLY_MAX,
  )
  if (anchors.length === 0) return { failed: false, summary: "nothing new to link" }
  if (dryRun) return { failed: false, summary: `dry run: would link ${anchors.length} expressions, no model called` }
  let tokens = NO_TOKENS
  const night = await linkNight({
    lemmas,
    anchors,
    readExisting: () => readStoredLinks(userId),
    write: async outcome => {
      if (apply) await sql.transaction(nightlyWrites(userId, outcome).map(write => sql.query(write.text, write.params)))
    },
    ask: async ({ label, system, message, schema }) => {
      const reply = await runClaude(message, {
        systemPrompt: system,
        jsonSchema: schema,
        timeoutMs: LINK_TIMEOUT_MS,
      })
      tokens = addTokens(tokens, reply.tokens)
      console.log(`  links ${label}: ${formatTokens(reply.tokens)}`)
      if (!reply.structured) throw new Error("no structured answer")
      return reply.structured
    },
    now: () => Date.now(),
    deadline: STARTED_AT + NIGHTLY_BUDGET_MS,
    log: line => console.log(`  links ${line}`),
    concurrency: LINK_CONCURRENCY,
  })
  writeFileSync(
    join(outDir, `${userId}.links.json`),
    JSON.stringify(
      {
        anchors,
        left: night.left,
        failures: night.failures,
        batches: night.done.map(outcome => ({
          marks: outcome.marks,
          rows: outcome.rows,
          updates: outcome.updates,
          cut: outcome.cut,
        })),
      },
      null,
      2,
    ) + "\n",
  )
  const looked = night.done.reduce((sum, outcome) => sum + outcome.marks.length, 0)
  const relations = night.done.reduce((sum, outcome) => sum + outcome.rows.length, 0)
  return {
    failed: night.failed,
    summary:
      `${looked} of ${anchors.length} expression(s) looked at in ${night.done.length} batch(es), ${relations} relation(s)` +
      (night.left ? `, ${night.left} left for tomorrow` : "") +
      (night.failures.length ? `, ${night.failures.length} batch(es) failed` : "") +
      ` · ${formatTokens(tokens)}` +
      (apply ? " · each batch written in its own transaction" : ""),
  }
}

const readTranslations = slug => {
  const path = join(BASE, slug, TRANSLATION_FILE)
  if (!existsSync(path)) return {}
  try {
    return JSON.parse(readFileSync(path, "utf8"))?.translations ?? {}
  } catch {
    return {}
  }
}

const translationsBySlug = new Map()
const translationOf = (slug, sentence) => {
  if (!translationsBySlug.has(slug)) translationsBySlug.set(slug, readTranslations(slug))
  return translationsBySlug.get(slug)[sentence] ?? null
}

let reviewLibrary: {
  index: ReturnType<typeof buildLibraryIndex>
  translationOf: (slug: string, sentence: string) => string | null
  episodeName: (slug: string) => string | null
  sentenceExists: (slug: string, sentence: string) => boolean
} | null = null
const planLibrary = () => {
  if (reviewLibrary) return reviewLibrary
  const episodes = [...library].sort((a, b) => a.slug.localeCompare(b.slug))
  const lines = new Map(episodes.map(episode => [episode.slug, new Set(episode.lines.map(line => line.text))]))
  const translations = new Map(episodes.map(episode => [episode.slug, readTranslations(episode.slug)]))
  reviewLibrary = {
    index: buildLibraryIndex(
      episodes.map(episode => ({
        slug: episode.slug,
        name: episode.name,
        lines: episode.lines.map(line => line.text),
      })),
    ),
    translationOf: (slug, sentence) => translations.get(slug)?.[sentence] ?? null,
    episodeName: slug => episodeName.get(slug) ?? null,
    sentenceExists: (slug, sentence) => lines.get(slug)?.has(sentence) ?? false,
  }
  return reviewLibrary
}

const planUnits = (rows, userId) =>
  rows
    .filter(row => String(row.user_id) === userId && row.kind === "selection" && row.lemma_key)
    .map(row => ({
      id: String(row.id),
      slug: String(row.slug),
      sentenceText: String(row.sentence_text),
      selectedText: text(row.selected_text),
      sentenceZh: text(row.sentence_zh),
      lemmaKey: String(row.lemma_key),
      lemmaDisplay: text(row.lemma_display),
      senseZh: text(row.sense_zh),
      searchPatterns: Array.isArray(json(row.search_patterns))
        ? json(row.search_patterns).filter(item => typeof item === "string")
        : [],
      senseNo: Number(row.sense_no),
      contentUpdatedAt: iso(row.content_updated_at),
      createdAt: iso(row.created_at),
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

const readPlanState = async (userId, day) => {
  const [existing, cards, applied, appliedToday, newToday, stored] = await sql.transaction(
    [
      sql.query(
        `select 1 from mentor_notes
         where user_id = $1 and kind = 'daily_plan' and period = $2`,
        [userId, today],
      ),
      sql.query(
        "select lemma_key, sense_no, due, state, lapses, suspended, row_version from review_cards where user_id = $1",
        [userId],
      ),
      sql.query(
        `select lemma_key, sense_no, source, slug, sentence_text, unit_id, kind, applied_at
         from review_attempts where user_id = $1 and applied_at is not null`,
        [userId],
      ),
      sql.query(
        `select count(*)::int as n from review_attempts
         where user_id = $1 and session_id = $2 and applied_at is not null`,
        [userId, today],
      ),
      sql.query(
        "select count(*)::int as n from review_cards where user_id = $1 and created_at >= $2 and created_at < $3",
        [userId, day.from, day.until],
      ),
      sql.query(
        `select id, lemma_key, sense_no, sentence_text, span, reference_zh, created_at from review_attempts
         where user_id = $1 and source = 'generated' and applied_at is null and sentence_text <> ''`,
        [userId],
      ),
    ],
    READ_ONLY,
  )
  return {
    exists: existing.length > 0,
    cards: cards.map(row => ({
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      due: new Date(row.due),
      state: Number(row.state),
      lapses: Number(row.lapses),
      suspended: Boolean(row.suspended),
      rowVersion: Number(row.row_version),
    })),
    applied: applied.map(row => ({
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      source: String(row.source),
      slug: text(row.slug),
      sentenceText: String(row.sentence_text),
      unitId: text(row.unit_id),
      kind: String(row.kind),
      appliedAt: iso(row.applied_at),
    })),
    appliedToday: Number(appliedToday[0]?.n ?? 0),
    newToday: Number(newToday[0]?.n ?? 0),
    stored: stored.map(row => ({
      id: String(row.id),
      lemmaKey: String(row.lemma_key),
      senseNo: Number(row.sense_no),
      text: String(row.sentence_text),
      span: String(row.span ?? ""),
      zh: text(row.reference_zh),
      createdAt: iso(row.created_at),
    })),
  }
}

const planUser = async (userId, unitRows) => {
  const day = dayBounds(today)
  const state = await readPlanState(userId, day)
  if (state.exists) return { userId, today, skipped: "today's plan is already written" as const }
  const units = planUnits(unitRows, userId)
  const dayStart = new Date(day.from)
  const dayEnd = new Date(day.until)
  const planned = planDay({
    sessionId: today,
    userId,
    dayStart,
    dayEnd,
    ...state,
    units,
    library: planLibrary(),
  })

  const report = {
    userId,
    today,
    reused: 0,
    asked: 0,
    written: 0,
    tokens: NO_TOKENS,
    model: null as string | null,
    modelError: null as string | null,
  }
  const reused = reuseSentences(planned.items, state.stored, today)
  const sentences = reused.sentences
  const rows = [...reused.copies]
  report.reused = reused.sentences.size
  const wanted = planned.items.filter(item => wantsSentence(item) && !sentences.has(item.generatedId))
  report.asked = wanted.length
  if (wanted.length) {
    try {
      const reply = await runClaude(contextMessage(contextItems(wanted, units)), {
        systemPrompt: promptText(REVIEW_PROMPTS.context.system),
        jsonSchema: REVIEW_CONTRACT.context.schema,
        timeoutMs: MODEL_TIMEOUT_MS,
        ...CONTEXT_MODEL,
      })
      report.tokens = reply.tokens
      report.model = reply.model
      const written = checkContexts(
        wanted.map(item => item.generatedId),
        reply.structured,
      )
      for (const item of wanted) {
        const sentence = written.get(item.generatedId)
        if (!sentence) continue
        sentences.set(item.generatedId, sentence)
        rows.push({
          id: item.generatedId,
          sessionId: today,
          lemmaKey: item.card.lemmaKey,
          senseNo: item.card.senseNo,
          ...sentence,
        })
      }
      report.written = written.size
    } catch (error) {
      report.modelError = error instanceof Error ? error.message : String(error)
    }
  }
  const resolved = resolveSentences(planned.items, sentences)
  const body = planBody({
    sessionId: today,
    dayStart,
    dayEnd,
    plannedAt: new Date(),
    ahead: planned.ahead,
    carriedOver: planned.carriedOver + resolved.carriedOver,
    items: resolved.items,
  })
  return { ...report, skipped: null, rows, body }
}

const writeDayPlan = async (userId, plan) => {
  const results = await sql.transaction([
    ...plan.rows.map(row =>
      sql.query(
        `insert into review_attempts (id, user_id, session_id, source, slug, sentence_text, span, lemma_key, sense_no,
           kind, reference_zh, prompt_version)
         values ($1, $2, $3, 'generated', null, $4, $5, $6, $7, 'translate', $8, $9)
         on conflict (id) do update set sentence_text = excluded.sentence_text, span = excluded.span,
           reference_zh = excluded.reference_zh, updated_at = now()
         where review_attempts.user_id = excluded.user_id and review_attempts.sentence_text = ''
           and review_attempts.applied_at is null`,
        [row.id, userId, row.sessionId, row.text, row.span, row.lemmaKey, row.senseNo, row.zh, REVIEW_PROMPTS.version],
      ),
    ),
    sql.query(
      `insert into mentor_notes (id, user_id, kind, period, status, body, prompt_version)
       values ($1, $2, 'daily_plan', $3, 'done', $4::jsonb, $5)
       on conflict (user_id, kind, period) where kind = 'daily_plan' do nothing
       returning id`,
      [randomUUID(), userId, today, JSON.stringify(plan.body), REVIEW_PROMPTS.version],
    ),
  ])
  return results[results.length - 1].length > 0
}

mkdirSync(outDir, { recursive: true })
console.log(
  `mentor nightly for ${today} (${LEARNER_UTC}), ${dryRun ? "dry run" : "apply"}` +
    (forceWeek ? ", weekly part forced" : "") +
    (only ? `, only ${only}` : "") +
    (onlyUser ? `, only ${onlyUser}` : ""),
)
const forUser = userId => onlyUser === null || userId === onlyUser
let users: string[]
let unitRows: Record<string, unknown>[]
try {
  users = only ? [] : (await readUsers()).filter(forUser)
  const units = unitsQuery([], null)
  unitRows = await sql.query(units.text, units.params)
} catch (error) {
  fail(`could not read users: ${describe(error)}`)
}
const planUsers = [
  ...new Set(unitRows.filter(row => row.kind === "selection" && row.lemma_key).map(row => String(row.user_id))),
]
  .filter(forUser)
  .sort()
console.log(
  `${users.length} user(s) with saved expressions, listening or review; ` +
    `${planUsers.length} user(s) with saved expressions to plan review for`,
)

const reports = new Map<string, UserReport>(
  users.map(userId => [
    userId,
    { userId, today, mode: dryRun ? "dry-run" : "apply", days: [], daysTokens: NO_TOKENS, week: null },
  ]),
)
const saveReport = (userId: string) =>
  writeFileSync(join(outDir, `${userId}.json`), JSON.stringify(reports.get(userId), null, 2) + "\n")

const vapid = vapidFromEnv(process.env)
const pushStep = async (userId: string, topic: string): Promise<PushReport> => {
  if (!vapid) return { skipped: ["no VAPID keys"], pushed: [], failures: [] }
  try {
    const pushed = await pushRecaps({ sql, vapid, userId, today, topics: [topic], dryRun: false })
    console.log(`  push: ${describePush(pushed)}`)
    return pushed
  } catch (error) {
    const reason = error instanceof Error ? error.message : describe(error)
    console.log(`  push failed: ${reason}`)
    return { skipped: [], pushed: [], failures: [reason] }
  }
}

const runRewrite = async (userId: string) => {
  const report: {
    userId: string
    mode: string
    rewriteWeek: string | null
    rewriteDays: string[]
    week: WeekPlan | null
    days: DayEntry[]
    daysTokens?: Tokens
    error?: string
  } = { userId, mode: dryRun ? "dry-run" : "apply", rewriteWeek, rewriteDays, week: null, days: [] }
  const save = () => writeFileSync(join(outDir, `${userId}.rewrite.json`), JSON.stringify(report, null, 2) + "\n")
  let weekPlan: WeekPlan | null = null
  if (rewriteWeek) {
    console.log(`user ${userId}: rewrite the week of ${rewriteWeek}`)
    const [row] = await sql.query(
      `select id from mentor_notes where user_id = $1 and kind = 'mentor_overview' and body->'week'->>'start' = $2
       order by period desc limit 1`,
      [userId, rewriteWeek],
    )
    if (!row) {
      report.error = `no overview for the week of ${rewriteWeek}`
      save()
      return false
    }
    weekPlan = await planWeek(userId, weekBounds(today), { rewrite: true, overviewId: String(row.id) })
    weekPlan.knownProfileIds = (
      await sql.query(
        "select id from learner_profile where user_id = $1 and kind in ('expression', 'pronunciation', 'habit')",
        [userId],
      )
    ).map(entry => String(entry.id))
    weekPlan.problems = validatePlan(weekPlan)
    report.week = weekPlan
    for (const problem of weekPlan.problems) console.log(`  ${problem}`)
    if (weekPlan.problems.length || !weekPlan.overview) {
      report.error = weekPlan.overview ? "the plan failed its checks; nothing written" : "no overview; nothing written"
      save()
      return false
    }
    if (apply) {
      const statements = rewriteStatements(weekPlan, DAILY_VERSION)
      await sql.transaction(statements.map(statement => sql.query(statement.text, statement.params)))
      console.log(`  wrote ${statements.length} statements in one transaction`)
    }
  }
  if (rewriteDays.length) {
    const end = addDayKey([...rewriteDays].sort().at(-1), 1)
    console.log(`user ${userId}: rewrite ${rewriteDays.join(", ")}`)
    const planned = await planDays(userId, { only: rewriteDays, end, listOverride: apply ? null : weekPlan })
    report.days = planned.days
    report.daysTokens = planned.tokens
    for (const entry of planned.days) {
      console.log(`  ${entry.day}: ${entry.failed ? "failed" : "ok"}`)
      for (const problem of entry.problems) console.log(`    ${problem}`)
    }
    const days = planned.days.filter(entry => entry.write && !entry.failed)
    if (apply && days.length) {
      const statements = rewriteStatements(
        { userId, model: planned.model, profileWrites: [], overview: null, lessons: [], days },
        DAY_SUMMARY_VERSION,
      )
      await sql.transaction(statements.map(statement => sql.query(statement.text, statement.params)))
      console.log(`  rewrote ${days.length} day record(s) in one transaction`)
    }
    if (days.length < planned.days.length) report.error = "a day failed; it was left as it was"
  }
  save()
  return !report.error
}

if (applyFrom !== null) {
  let ok = false
  try {
    const report = JSON.parse(readFileSync(applyFrom, "utf8"))
    const statements = reportStatements(report, onlyUser, {
      weekVersion: DAILY_VERSION,
      dayVersion: DAY_SUMMARY_VERSION,
    })
    await sql.transaction(statements.map(statement => sql.query(statement.text, statement.params)))
    console.log(`user ${onlyUser}: wrote ${applyFrom} as it was, ${statements.length} statements in one transaction`)
    ok = true
  } catch (error) {
    console.log(`apply-from failed: ${error instanceof Error ? error.message : describe(error)}`)
  }
  process.exit(ok ? 0 : 1)
}

if (rewriting) {
  let ok = false
  try {
    ok = await runRewrite(onlyUser!)
  } catch (error) {
    console.log(`rewrite failed: ${error instanceof Error ? error.message : describe(error)}`)
  }
  process.exit(ok ? 0 : 1)
}

let dayFailed = 0
for (const userId of users) {
  console.log(`user ${userId}: day records`)
  const report = reports.get(userId)!
  try {
    const planned = await planDays(userId)
    report.days = planned.days.map(entry => ({ ...entry, written: false }))
    report.daysTokens = planned.tokens
    report.daysModel = planned.model
    for (const entry of planned.days) {
      const what = entry.body.empty
        ? "empty"
        : entry.failed
          ? "no notes"
          : `notes, ${entry.body.next ? "a next step" : "no next step"}`
      console.log(`  ${entry.day} (${entry.why}): ${what}${entry.write ? "" : ", not written"}`)
      for (const problem of entry.problems) {
        console.log(`    ${problem}`)
        if (entry.failed) note("error", `Day record: ${problem}`)
      }
    }
    const toWrite = planned.days.filter(entry => entry.write)
    if (apply && toWrite.length) {
      console.log(`  wrote ${await writeDays(userId, toWrite)} day record(s) in one transaction`)
      for (const entry of report.days) entry.written = entry.write
    }
    if (apply) report.push = { ...report.push, day: await pushStep(userId, "day") }
    if (planned.days.length === 0) console.log("  nothing to write")
    else console.log(`  ${planned.days.length} day(s) · ${formatTokens(planned.tokens)}`)
    if (planned.days.some(entry => entry.failed)) dayFailed += 1
  } catch (error) {
    dayFailed += 1
    report.daysError = error instanceof Error ? error.message : describe(error)
    console.log(`  day records failed, nothing written: ${report.daysError}`)
    note("error", `Day records failed, nothing written: ${report.daysError}`)
  }
  saveReport(userId)
}

let planFailed = 0
for (const userId of planUsers) {
  console.log(`user ${userId}: today's review`)
  try {
    const plan = await planUser(userId, unitRows)
    if (plan.skipped) {
      console.log(`  skipped: ${plan.skipped}`)
    } else {
      const generated = plan.body.items.filter(item => item.sentence?.source === "generated").length
      console.log(
        `  ${plan.body.items.length} card(s), ${plan.body.carriedOver} carried over` +
          (plan.body.limit === null ? ", brought forward" : "") +
          `; mentor sentences: ${generated} (${plan.reused} kept, ${plan.written}/${plan.asked} written` +
          (plan.asked ? ` · ${formatTokens(plan.tokens)}` : "") +
          ")",
      )
      if (plan.modelError) {
        console.log(`  mentor sentences failed, saved sentences used: ${plan.modelError}`)
        note("warning", `Mentor sentences failed, saved sentences used: ${plan.modelError}`)
      }
      if (apply) {
        const wrote = await writeDayPlan(userId, plan)
        console.log(
          wrote
            ? `  wrote the plan and ${plan.rows.length} sentence row(s) in one transaction`
            : "  another run wrote today's plan first; kept it",
        )
      }
    }
    writeFileSync(join(outDir, `${userId}.plan.json`), JSON.stringify(plan, null, 2) + "\n")
  } catch (error) {
    planFailed += 1
    const reason = error instanceof Error ? error.message : describe(error)
    console.log(`  today's review failed, nothing written: ${reason}`)
    note("error", `Today's review failed, nothing written: ${reason}`)
  }
}

let failed = 0
let degraded = 0
let linkFailed = 0
for (const userId of users) {
  console.log(`user ${userId}: week`)
  const report = reports.get(userId)!
  try {
    const overviews = await sql.query(
      `select body->'week' as week from mentor_notes
       where user_id = $1 and kind = 'mentor_overview' and jsonb_typeof(body->'week') = 'object'`,
      [userId],
    )
    const decision = needsWeek({ today, overviews: overviews.map(row => ({ week: json(row.week) })), force: forceWeek })
    report.week = { start: decision.week.start, end: decision.week.end, ran: decision.run, reason: decision.reason }
    console.log(`  weekly part ${decision.run ? "runs" : "skipped"}: ${decision.reason}`)
    if (decision.run) {
      const plan: WeekPlan = await planWeek(userId, decision.week)
      plan.knownProfileIds = (
        await sql.query(
          "select id from learner_profile where user_id = $1 and kind in ('expression', 'pronunciation', 'habit')",
          [userId],
        )
      ).map(row => String(row.id))
      const problems = validatePlan(plan)
      plan.problems = problems
      report.week = { ...report.week, ...plan }
      console.log(
        `  plan: ${plan.profileWrites.length} profile writes, ${plan.lessons.length} lessons, ` +
          (plan.overview
            ? `review ${Object.values(plan.overview.review).filter(section => section !== null).length} of 5 sections`
            : "no overview") +
          ` · ${formatTokens(plan.tokens)}`,
      )
      if (problems.length) {
        failed += 1
        console.log(`  not written — the plan failed its checks:`)
        for (const problem of problems) {
          console.log(`    ${problem}`)
          note("error", `Weekly plan not written, failed its checks: ${problem}`)
        }
      } else {
        if (apply) console.log(`  wrote ${await writePlan(plan)} statements in one transaction`)
        if (!plan.overview) {
          degraded += 1
          note("error", "Weekly part produced no overview: no practice this week, the previous overview kept")
        } else if (apply) report.push = { ...report.push, week: await pushStep(userId, "week") }
      }
    }
  } catch (error) {
    failed += 1
    report.weekError = error instanceof Error ? error.message : describe(error)
    console.log(`  weekly part failed, nothing written: ${report.weekError}`)
    note("error", `Weekly part failed, nothing written: ${report.weekError}`)
  }
  saveReport(userId)
  try {
    const linked = await linkUser(userId)
    console.log(`  links: ${linked.summary}`)
    if (linked.failed) {
      linkFailed += 1
      note("error", `Linking: ${linked.summary}`)
    }
  } catch (error) {
    linkFailed += 1
    const reason = error instanceof Error ? error.message : describe(error)
    console.log(`  links failed, nothing written or marked: ${reason}`)
    note("error", `Linking failed, nothing written or marked: ${reason}`)
  }
}
console.log(
  `done: ${users.length} user(s) ${apply ? "written" : "planned"}, review planned for ${planUsers.length}` +
    (dayFailed ? `, day records incomplete for ${dayFailed}` : "") +
    (planFailed ? `, today's review failed for ${planFailed}` : "") +
    (failed ? `, weekly part failed for ${failed}` : "") +
    (degraded ? `, ${degraded} without practice (overview kept from before)` : "") +
    (linkFailed ? `, linking failed for ${linkFailed}` : ""),
)
annotate()
process.exit(dayFailed || planFailed || failed || degraded || linkFailed ? 1 : 0)
