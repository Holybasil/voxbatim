/**
 * The database boundary: the Neon client, and the one place a `units` row becomes a `Unit`.
 *
 * The driver is the HTTP one. It is connectionless, which is the property the free plan's 100
 * CU-hours depends on — a persistent socket keeps the compute awake between requests. Swapping the
 * driver, or the database, is meant to touch this file and `scripts/db-migrate.ts` and nothing
 * else.
 *
 * Server-only. Nothing under a "use client" boundary may import this.
 */
import { neon, neonConfig } from "@neondatabase/serverless"
import "server-only"

import type { UnitKind } from "../../shared/selection.ts"
import { devPausedFetch } from "./dev-db-paused"
import type { EpisodeCompletion } from "./episode-completions"
import type { EpisodeProgress } from "./episode-progress"
import type { KnowledgeNote, NoteLine } from "./knowledge-note"
import type { Unit, UnitEnrich } from "./units-store"

if (process.env.NODE_ENV === "development") neonConfig.fetchFunction = devPausedFetch

/**
 * A new client per call rather than a module-level one.
 *
 * `neon()` opens nothing — it parses the URL and returns a function — so there is no connection to
 * reuse and nothing to gain from caching. What caching would cost is a stale URL surviving an
 * environment change, which on a serverless platform is a failure that outlives its cause.
 *
 * Throws when `DATABASE_URL` is missing. That is the right direction: this is only ever reached from
 * an API route, so the failure lands as a 500 on the saving path while playback, captions and
 * translations — which never touch it — are untouched.
 */
export const db = () => {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")
  return neon(url)
}

export type Sql = ReturnType<typeof db>

export const READ_ONLY = { isolationLevel: "RepeatableRead", readOnly: true } as const

export const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : String(value))

export const REVIEW_CARDS = `select lemma_key, sense_no, suspended, (card->>'scheduledDays')::float8 as interval_days
  from review_cards where user_id = $1`

export const toCards = (rows: Record<string, unknown>[]) =>
  rows.map(row => ({
    lemmaKey: String(row.lemma_key),
    senseNo: Number(row.sense_no),
    intervalDays: Number(row.interval_days ?? 0),
    suspended: Boolean(row.suspended),
  }))

export const toSenses = (rows: Record<string, unknown>[]) =>
  rows.map(row => ({ lemmaKey: String(row.lemma_key), senseNo: Number(row.sense_no) }))

/** The columns a `Unit` is built from, in one place. `select *` would also carry the tombstone and
 * `user_id`, which the client has no use for. */
export const UNIT_COLUMNS =
  "id, kind, slug, selected_text, sentence_text, sentence_zh, lemma_key, lemma_display, pos, lexical_type, sense_zh, search_patterns, sense_no, sense_pending, content_source, content_updated_at, created_at, updated_at"

/**
 * A row from Postgres as the client's `Unit`.
 *
 * Timestamps arrive as `Date` from the driver's type parser and as strings from anything that
 * stringified the row on the way — a cached response, a test fixture, a hand-written import. Both
 * are normalised to ISO here, because `Unit.createdAt` is typed as a string and a `Date` leaking
 * through would only be noticed when something tried to sort by it.
 */
export const toUnit = (row: Record<string, unknown>): Unit => ({
  id: String(row.id),
  kind: row.kind as UnitKind,
  slug: String(row.slug),
  selectedText: row.selected_text === null || row.selected_text === undefined ? null : String(row.selected_text),
  sentenceText: String(row.sentence_text),
  sentenceZh: row.sentence_zh === null || row.sentence_zh === undefined ? null : String(row.sentence_zh),
  enrich: toEnrich(row),
  senseNo: Number.isInteger(row.sense_no) ? (row.sense_no as number) : 1,
  sensePending: row.sense_pending === true,
  contentSource: typeof row.content_source === "string" ? row.content_source : "",
  contentUpdatedAt: toIso(row.content_updated_at ?? row.created_at),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
})

const toEnrich = (row: Record<string, unknown>): UnitEnrich | null => {
  if (typeof row.lemma_key !== "string" || row.lemma_key === "") return null
  const patterns = Array.isArray(row.search_patterns) ? row.search_patterns : []
  return {
    lemmaKey: row.lemma_key,
    lemmaDisplay: typeof row.lemma_display === "string" ? row.lemma_display : row.lemma_key,
    pos: typeof row.pos === "string" ? row.pos : "",
    lexicalType: typeof row.lexical_type === "string" ? row.lexical_type : "",
    senseZh: typeof row.sense_zh === "string" ? row.sense_zh : "",
    searchPatterns: patterns.filter((pattern): pattern is string => typeof pattern === "string"),
  }
}

/** The columns an `EpisodeProgress` is built from. `user_id` is never sent to a client. */
export const PROGRESS_COLUMNS = "slug, position_seconds, duration_seconds, updated_at"

/**
 * A row from `episode_progress` as the client's `EpisodeProgress`.
 *
 * `double precision` arrives as a JS number from the driver, but a value that somehow is not one
 * becomes 0 rather than NaN: NaN would propagate silently through `progressFraction` into a bar with
 * no width, which looks exactly like "not started" and is not the same thing.
 */
export const toProgress = (row: Record<string, unknown>): EpisodeProgress => ({
  slug: String(row.slug),
  positionSeconds: toNumber(row.position_seconds) ?? 0,
  durationSeconds: toNumber(row.duration_seconds),
  updatedAt: toIso(row.updated_at),
})

export const COMPLETION_COLUMNS = "slug, finished_at"

export const toCompletion = (row: Record<string, unknown>): EpisodeCompletion => ({
  slug: String(row.slug),
  finishedAt: toIso(row.finished_at),
})

export const NOTE_COLUMNS = "id, slug, first_occurrence, lines, body, created_at, updated_at"

const toNoteLine = (value: unknown): NoteLine | null => {
  if (typeof value !== "object" || value === null) return null
  const line = value as Record<string, unknown>
  if (typeof line.text !== "string") return null
  return { text: line.text, zh: typeof line.zh === "string" ? line.zh : null }
}

export const toNote = (row: Record<string, unknown>): KnowledgeNote => ({
  id: String(row.id),
  slug: String(row.slug),
  firstOccurrence: Number.isInteger(row.first_occurrence) ? (row.first_occurrence as number) : 0,
  lines: (Array.isArray(row.lines) ? row.lines : []).flatMap(line => toNoteLine(line) ?? []),
  body: typeof row.body === "string" ? row.body : "",
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
})

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const toIso = (value: unknown) => {
  if (value instanceof Date) return value.toISOString()
  const parsed = new Date(String(value))
  // An unparseable timestamp is not worth throwing over — it would take down a whole collection for
  // one bad row — but it must not become the string "Invalid Date" either.
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString()
}
