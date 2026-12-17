import "server-only"

import { isRecord } from "../../shared/guards.ts"
import type { Assessment } from "./azure-pronunciation"
import type { Sql } from "./db"
import type { ShadowVerdict } from "./shadow-verdict"

const asAssessment = (value: unknown): Assessment | null =>
  isRecord(value) && Array.isArray(value.words) ? (value as unknown as Assessment) : null

export const readOriginal = async (sql: Sql, slug: string, sentenceText: string): Promise<Assessment | null> => {
  const rows = await sql.query(`select result from shadow_originals where slug = $1 and sentence_text = $2`, [
    slug,
    sentenceText,
  ])
  return rows.length ? asAssessment(rows[0].result) : null
}

export const hasOriginal = async (sql: Sql, slug: string, sentenceText: string) =>
  (await sql.query(`select 1 from shadow_originals where slug = $1 and sentence_text = $2`, [slug, sentenceText]))
    .length > 0

export const saveOriginal = (sql: Sql, slug: string, sentenceText: string, result: Assessment, audioMs: number) =>
  sql.query(
    `insert into shadow_originals (slug, sentence_text, result, audio_ms) values ($1, $2, $3::jsonb, $4)
      on conflict (slug, sentence_text) do nothing`,
    [slug, sentenceText, JSON.stringify(result), audioMs],
  )

export interface AttemptRow {
  id: string
  userId: string
  slug: string
  sentenceText: string
  verdict: ShadowVerdict
  assessment: Assessment
  audioMs: number
  raw: unknown
}

export const insertAttempt = (sql: Sql, row: AttemptRow) =>
  sql.query(
    `insert into shadow_attempts
      (id, user_id, slug, sentence_text, score, pron, accuracy, fluency, completeness, prosody, words, audio_ms, raw)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13::jsonb)`,
    [
      row.id,
      row.userId,
      row.slug,
      row.sentenceText,
      row.verdict.score,
      row.assessment.pron,
      row.assessment.accuracy,
      row.assessment.fluency,
      row.assessment.completeness,
      row.assessment.prosody,
      JSON.stringify(row.verdict.words),
      row.audioMs,
      JSON.stringify(row.raw),
    ],
  )
