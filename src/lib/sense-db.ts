import type { Sql } from "./db"
import { chargeModelCall } from "./mentor-db"
import { judgeSense } from "./mentor-model"

export interface SenseOutcome {
  judged: number
  failed: number
  fuse: boolean
}

interface KnownSense {
  sense_no: number
  sense_zh: string
  example: string
}

const readPending = async (sql: Sql, userId: string, lemmaKeys: readonly string[] | null) =>
  sql.query(
    `select id, lemma_key, lemma_display, sense_zh, sentence_text from units
     where user_id = $1 and sense_pending and deleted_at is null and lemma_key is not null
       and ($2::text[] is null or lemma_key = any($2::text[]))
     order by created_at asc`,
    [userId, lemmaKeys],
  )

export const readKnown = async (sql: Sql, userId: string, lemmaKey: string) => {
  const [units, cards] = await sql.transaction([
    sql.query(
      `select distinct on (sense_no) sense_no, sense_zh, sentence_text from units
       where user_id = $1 and lemma_key = $2 and not sense_pending and deleted_at is null
       order by sense_no, created_at asc`,
      [userId, lemmaKey],
    ),
    sql.query("select coalesce(max(sense_no), 0)::int as top from review_cards where user_id = $1 and lemma_key = $2", [
      userId,
      lemmaKey,
    ]),
  ])
  const senses: KnownSense[] = units.map(row => ({
    sense_no: Number(row.sense_no),
    sense_zh: String(row.sense_zh ?? ""),
    example: String(row.sentence_text),
  }))
  const top = Math.max(Number(cards[0]?.top ?? 0), ...senses.map(sense => sense.sense_no), 0)
  return { senses, top }
}

export const settledSense = (known: { senses: readonly { sense_no: number }[]; top: number }, senseNo: number) => {
  const matched = known.senses.some(sense => sense.sense_no === senseNo)
  if (senseNo !== 0 && !matched) throw new Error(`sense ${senseNo} is not one of the senses offered`)
  return matched ? senseNo : known.top + 1
}

export const pickSense = async (
  sql: Sql,
  userId: string,
  known: Awaited<ReturnType<typeof readKnown>>,
  row: Record<string, unknown>,
) => {
  if (!(await chargeModelCall(sql, userId))) return null
  const { value } = await judgeSense(
    {
      lemma: String(row.lemma_display ?? row.lemma_key),
      senses: known.senses,
      next: { sense_zh: String(row.sense_zh ?? ""), sentence: String(row.sentence_text) },
    },
    { sql, userId },
  )
  return settledSense(known, value.sense_no)
}

const settle = (sql: Sql, userId: string, id: string, lemmaKey: string, senseNo: number) =>
  sql.query(
    `update units set sense_no = $4, sense_pending = false, sense_claimed_at = null, updated_at = now()
     where user_id = $1 and id = $2 and lemma_key = $3 and sense_pending`,
    [userId, id, lemmaKey, senseNo],
  )

const CLAIM_SECONDS = 90
const CLAIM_WAIT_MS = 1_000
const CLAIM_ATTEMPTS = 15

export const lockLemma = (sql: Sql, userId: string, lemmaKey: string) =>
  sql.query("select pg_advisory_xact_lock(hashtext($1), hashtext($2))", [userId, lemmaKey])

const claim = async (sql: Sql, userId: string, id: string, lemmaKey: string) => {
  const [, rows] = await sql.transaction([
    lockLemma(sql, userId, lemmaKey),
    sql.query(
      `with claimed as (
         update units set sense_claimed_at = now()
         where user_id = $1 and id = $2 and sense_pending and deleted_at is null
           and (sense_claimed_at is null or sense_claimed_at < now() - make_interval(secs => $4))
           and not exists (
             select 1 from units o
             where o.user_id = $1 and o.lemma_key = $3 and o.id <> $2 and o.sense_pending and o.deleted_at is null
               and o.sense_claimed_at >= now() - make_interval(secs => $4))
         returning id)
       select exists (select 1 from claimed) as claimed,
         exists (select 1 from units where user_id = $1 and id = $2 and sense_pending and deleted_at is null) as pending`,
      [userId, id, lemmaKey, CLAIM_SECONDS],
    ),
  ])
  return { claimed: rows[0]?.claimed === true, pending: rows[0]?.pending === true }
}

const release = (sql: Sql, userId: string, id: string) =>
  sql.query("update units set sense_claimed_at = null where user_id = $1 and id = $2 and sense_pending", [userId, id])

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

const waitForClaim = async (sql: Sql, userId: string, id: string, lemmaKey: string, wait: typeof sleep) => {
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const { claimed, pending } = await claim(sql, userId, id, lemmaKey)
    if (claimed || !pending) return claimed
    await wait(CLAIM_WAIT_MS)
  }
  return false
}

export const judgeSenses = async (
  sql: Sql,
  userId: string,
  lemmaKeys: readonly string[] | null,
  wait: typeof sleep = sleep,
): Promise<SenseOutcome> => {
  const outcome: SenseOutcome = { judged: 0, failed: 0, fuse: false }
  for (const row of await readPending(sql, userId, lemmaKeys)) {
    const id = String(row.id)
    const lemmaKey = String(row.lemma_key)
    if (!(await waitForClaim(sql, userId, id, lemmaKey, wait))) continue
    try {
      const known = await readKnown(sql, userId, lemmaKey)
      if (known.senses.length === 0) {
        await settle(sql, userId, id, lemmaKey, known.top + 1)
        outcome.judged++
        continue
      }
      const senseNo = await pickSense(sql, userId, known, row)
      if (senseNo === null) {
        outcome.fuse = true
        await release(sql, userId, id)
        break
      }
      await settle(sql, userId, id, lemmaKey, senseNo)
      outcome.judged++
    } catch (error) {
      console.error("sense judgement:", error)
      outcome.failed++
      await release(sql, userId, id).catch(() => {})
    }
  }
  return outcome
}
