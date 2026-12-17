import "server-only"

import { COMPLETION_COLUMNS, NOTE_COLUMNS, PROGRESS_COLUMNS, type Sql, toCompletion, toNote, toProgress } from "./db"
import type { KnowledgeNote } from "./knowledge-note"
import { readListeningTotals } from "./listening-db"
import type { EpisodeNoteCount, Listening, NotesListening } from "./mentor-list-page"

export const readListening = async (sql: Sql, userId: string, slugs: readonly string[] | null): Promise<Listening> => {
  const only = slugs === null ? null : [...slugs]
  const [progress, completions] = await Promise.all([
    sql.query(
      `select ${PROGRESS_COLUMNS} from episode_progress
        where user_id = $1 and ($2::text[] is null or slug = any($2::text[]))`,
      [userId, only],
    ),
    sql.query(
      `select ${COMPLETION_COLUMNS} from episode_completions
        where user_id = $1 and ($2::text[] is null or slug = any($2::text[]))`,
      [userId, only],
    ),
  ])
  return { progress: progress.map(toProgress), completions: completions.map(toCompletion) }
}

export const readNoteCounts = async (
  sql: Sql,
  userId: string,
  slugs: readonly string[],
): Promise<EpisodeNoteCount[]> => {
  if (slugs.length === 0) return []
  const rows = await sql.query(
    `select slug, count(*)::int as count from knowledge_notes
      where user_id = $1 and slug = any($2::text[]) and deleted_at is null
      group by slug`,
    [userId, [...slugs]],
  )
  return rows.map(row => ({ slug: String(row.slug), count: Number(row.count) }))
}

export const readNotesListening = async (
  sql: Sql,
  userId: string,
  slugs: readonly string[],
): Promise<NotesListening> => {
  const [totals, { completions }] = await Promise.all([
    readListeningTotals(sql, userId, slugs),
    readListening(sql, userId, slugs),
  ])
  return { totals, completions }
}

export const readNotesById = async (sql: Sql, userId: string, ids: readonly string[]): Promise<KnowledgeNote[]> => {
  if (ids.length === 0) return []
  const rows = await sql.query(
    `select ${NOTE_COLUMNS} from knowledge_notes
      where user_id = $1 and id = any($2::text[]) and deleted_at is null`,
    [userId, [...ids]],
  )
  return rows.map(toNote)
}
