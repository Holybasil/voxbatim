import type { ShadowRawWord, ShadowRow, ShadowWord } from "../../shared/shadow.ts"
import { iso } from "./db"
import { learnerDayKey } from "./learner-context"

export const SHADOW_TAKE_COLUMNS = `slug, sentence_text, score, words, created_at,
  case when words @> '[{"lit": false}]' then raw->'NBest'->0->'Words' end as raw_words`

export const toShadowRows = (rows: readonly Record<string, unknown>[]): ShadowRow[] =>
  rows.flatMap(row =>
    Array.isArray(row.words)
      ? [
          {
            day: learnerDayKey(iso(row.created_at)),
            at: iso(row.created_at),
            slug: String(row.slug),
            sentence: String(row.sentence_text),
            score: Number(row.score),
            words: row.words as ShadowWord[],
            rawWords: Array.isArray(row.raw_words) ? (row.raw_words as ShadowRawWord[]) : null,
          },
        ]
      : [],
  )
