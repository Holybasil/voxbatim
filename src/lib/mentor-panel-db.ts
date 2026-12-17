import { randomUUID } from "crypto"

import { READ_ONLY, REVIEW_CARDS, type Sql, iso, toCards, toSenses } from "./db"
import { type BubbleAnswer, type OverviewAnswer, liveTiers, parseOverviewBody, practiseRows } from "./mentor-overview"
import { readLatestNotes, readPractiseDone } from "./records-db"
import { cardKey } from "./review-plan"

export const readBubble = async (sql: Sql, userId: string): Promise<BubbleAnswer> => {
  const [goal, notes] = await Promise.all([
    sql.query("select 1 from learner_profile where user_id = $1 and kind = 'goal' and retired_at is null", [userId]),
    readLatestNotes(sql, userId),
  ])
  return {
    hasGoal: goal.length > 0,
    day: notes.latestDay
      ? {
          id: notes.latestDay.id,
          period: notes.latestDay.day,
          empty: notes.latestDay.empty,
          seen: notes.latestDay.seen,
        }
      : null,
    week: notes.latestWeek,
  }
}

export const readOverview = async (sql: Sql, userId: string): Promise<OverviewAnswer> => {
  const [cards, units, latest, goal] = await sql.transaction(
    [
      sql.query(REVIEW_CARDS, [userId]),
      sql.query(
        `select distinct on (lemma_key, sense_no) lemma_key, sense_no, coalesce(lemma_display, lemma_key) as display
         from units where user_id = $1 and deleted_at is null and kind = 'selection' and lemma_key is not null
         order by lemma_key, sense_no, created_at desc`,
        [userId],
      ),
      sql.query(
        `select id, period, created_at, body from mentor_notes
         where user_id = $1 and kind = 'mentor_overview' and status = 'done'
         order by period desc limit 1`,
        [userId],
      ),
      sql.query(
        "select note_zh from learner_profile where user_id = $1 and kind = 'goal' and retired_at is null limit 1",
        [userId],
      ),
    ],
    READ_ONLY,
  )

  const names = new Map(units.map(row => [cardKey(String(row.lemma_key), Number(row.sense_no)), String(row.display)]))
  const tiers = liveTiers(toCards(cards), toSenses(units))
  const body = latest[0] ? parseOverviewBody(latest[0].body) : null
  const done =
    latest[0] && body
      ? await readPractiseDone(sql, userId, { id: String(latest[0].id), createdAt: iso(latest[0].created_at) }, [])
      : null

  return {
    goal: goal[0] ? String(goal[0].note_zh) : null,
    overview:
      latest[0] && body
        ? {
            id: String(latest[0].id),
            period: String(latest[0].period),
            practise: practiseRows(body.practise, tiers, names, done?.rows),
          }
        : null,
  }
}

export const writeGoal = async (sql: Sql, userId: string, text: string): Promise<string | null> => {
  if (text === "") {
    await sql.query(
      `update learner_profile set retired_at = now(), updated_at = now()
       where user_id = $1 and kind = 'goal' and retired_at is null`,
      [userId],
    )
    return null
  }
  const rows = await sql.query(
    `insert into learner_profile (id, user_id, kind, note_zh, evidence)
     values ($1, $2, 'goal', $3, '[]'::jsonb)
     on conflict (user_id) where kind = 'goal' and retired_at is null
     do update set note_zh = excluded.note_zh, updated_at = now()
     returning note_zh`,
    [randomUUID(), userId, text],
  )
  return String(rows[0].note_zh)
}
