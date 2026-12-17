import "server-only"

import type { Sql } from "./db"
import type { ListeningTotal } from "./listening"

export const readListeningTotals = async (
  sql: Sql,
  userId: string,
  slugs: readonly string[] | null = null,
): Promise<ListeningTotal[]> => {
  const rows = await sql.query(
    `select slug, sum(seconds)::float8 as seconds from episode_listening
      where user_id = $1 and ($2::text[] is null or slug = any($2::text[]))
      group by slug`,
    [userId, slugs === null ? null : [...slugs]],
  )
  return rows.map(row => ({ slug: String(row.slug), seconds: Number(row.seconds) }))
}
