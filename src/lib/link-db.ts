import { READ_ONLY, type Sql } from "./db"
import { type ExpressionLink, type LinkMap, isRelation } from "./expression-links"

const textOrNull = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : null)

const numberOrNull = (value: unknown) => (value === null || value === undefined ? null : Number(value))

export const readLinks = async (sql: Sql, userId: string): Promise<LinkMap> => {
  const rows = await sql.query(
    `select lemma_a, lemma_b, relation, note_for_a, note_for_b, rank_for_a, rank_for_b
     from expression_links where user_id = $1`,
    [userId],
  )
  return {
    links: rows.flatMap((row): ExpressionLink[] =>
      isRelation(row.relation)
        ? [
            {
              a: String(row.lemma_a),
              b: String(row.lemma_b),
              relation: row.relation,
              noteForA: textOrNull(row.note_for_a),
              noteForB: textOrNull(row.note_for_b),
              rankForA: numberOrNull(row.rank_for_a),
              rankForB: numberOrNull(row.rank_for_b),
            },
          ]
        : [],
    ),
  }
}

export const readConfusableLinks = async (sql: Sql, userId: string) => {
  const [links, saved] = await sql.transaction(
    [
      sql.query(
        `select lemma_a, lemma_b, note_for_a, note_for_b from expression_links
         where user_id = $1 and relation = 'confusable'`,
        [userId],
      ),
      sql.query(
        `select distinct on (lemma_key) lemma_key, coalesce(lemma_display, lemma_key) as lemma_display from units
         where user_id = $1 and deleted_at is null and lemma_key is not null and lemma_key <> ''
         order by lemma_key, created_at desc`,
        [userId],
      ),
    ],
    READ_ONLY,
  )
  return {
    links: links.map(row => ({
      a: String(row.lemma_a),
      b: String(row.lemma_b),
      relation: "confusable" as const,
      noteForA: textOrNull(row.note_for_a),
      noteForB: textOrNull(row.note_for_b),
    })),
    saved: new Map(saved.map(row => [String(row.lemma_key), String(row.lemma_display)])),
  }
}
