import { type Sql, UNIT_COLUMNS, toUnit } from "./db"
import { lockLemma, pickSense, readKnown } from "./sense-db"

interface LemmaMove {
  userId: string
  unitId: string
  fromKey: string
  toKey: string
  toDisplay: string
  source: string
  senseZh: string
}

const isRef = (entry: string, key: string, sense: string) =>
  `(${entry}->>'lemmaKey' = ${key} and (${entry}->>'senseNo')::int = ${sense})`

const swapRefs = (members: string, from: string, fromSense: string, to: string, toSense: string) => `(
  select coalesce(jsonb_agg(member), '[]'::jsonb) from (
    select distinct case when ${isRef("r", from, fromSense)}
      then jsonb_build_object('lemmaKey', ${to}, 'senseNo', ${toSense}) else r end as member
    from jsonb_array_elements(${members}) r) d)`

const PRACTISE = `case when jsonb_typeof(n.body->'practise') = 'array' then n.body->'practise' else '[]'::jsonb end`

const movePractise = (user: string, from: string, fromSense: string, to: string, toSense: string, using = "") =>
  `update mentor_notes n set body = jsonb_set(n.body, '{practise}', (
      select coalesce(jsonb_agg(case
          when ${isRef("e", from, fromSense)} then e || jsonb_build_object('lemmaKey', ${to}, 'senseNo', ${toSense})
          when jsonb_typeof(e->'members') = 'array'
            then jsonb_set(e, '{members}', ${swapRefs("e->'members'", from, fromSense, to, toSense)})
          else e end order by at), '[]'::jsonb)
      from jsonb_array_elements(${PRACTISE}) with ordinality x(e, at)
      where not (${isRef("e", from, fromSense)}
        and exists (select 1 from jsonb_array_elements(${PRACTISE}) t where ${isRef("t", to, toSense)})))), updated_at = now()
    ${using}
    where n.user_id = ${user} and n.kind = 'mentor_overview' and jsonb_typeof(n.body->'practise') = 'array'
      and exists (select 1 from jsonb_array_elements(${PRACTISE}) e
        where ${isRef("e", from, fromSense)}
          or e->'members' @> jsonb_build_array(jsonb_build_object('lemmaKey', ${from}, 'senseNo', ${fromSense})))`

const SNAPSHOT = `insert into lemma_move
  select $1, $2, u.lemma_key, u.sense_no, $4, $5, $6, $7,
    exists (select 1 from units o where o.user_id = $1 and o.lemma_key = u.lemma_key and o.sense_no = u.sense_no
      and o.id <> u.id and o.deleted_at is null),
    not exists (select 1 from units o where o.user_id = $1 and o.lemma_key = u.lemma_key
      and o.id <> u.id and o.deleted_at is null),
    exists (select 1 from units o where o.user_id = $1 and o.lemma_key = $4 and o.id <> u.id and o.deleted_at is null)
      or exists (select 1 from review_cards c where c.user_id = $1 and c.lemma_key = $4),
    greatest(
      (select coalesce(max(c.sense_no), 0) from review_cards c where c.user_id = $1 and c.lemma_key = $4),
      (select coalesce(max(o.sense_no), 0) from units o where o.user_id = $1 and o.lemma_key = $4
        and o.id <> u.id and o.deleted_at is null)) + 1
  from units u
  where u.user_id = $1 and u.id = $2 and u.deleted_at is null and u.lemma_key = $3 and $3 <> $4`

const OTHER = `case when l.lemma_a = m.old_key then l.lemma_b else l.lemma_a end`
const NEW_IS_A = `m.new_key collate "C" < (${OTHER}) collate "C"`
const SWAPPED = `(l.lemma_a = m.old_key) <> (${NEW_IS_A})`

const MOVE = [
  `create temp table lemma_move (
    uid text, unit_id text, old_key text, old_sense integer, new_key text, new_display text, new_source text,
    new_sense_zh text, shared boolean, orphaned boolean, occupied boolean, new_sense integer) on commit drop`,
  `update learner_profile p set lemma_key = m.new_key, sense_no = m.new_sense, updated_at = now()
    from lemma_move m
    where not m.shared and p.user_id = m.uid and p.kind = 'expression'
      and p.lemma_key = m.old_key and p.sense_no = m.old_sense
      and not exists (select 1 from learner_profile q where q.user_id = m.uid and q.kind = 'expression'
        and q.lemma_key = m.new_key and q.sense_no = m.new_sense)`,
  `${movePractise("m.uid", "m.old_key", "m.old_sense", "m.new_key", "m.new_sense", "from lemma_move m")}
      and not m.shared`,
  `update review_attempts a set lemma_key = m.new_key, sense_no = m.new_sense, updated_at = now()
    from lemma_move m
    where not m.shared and a.user_id = m.uid and a.lemma_key = m.old_key and a.sense_no = m.old_sense`,
  `update review_cards c set lemma_key = m.new_key, sense_no = m.new_sense, row_version = c.row_version + 1,
      updated_at = now()
    from lemma_move m
    where not m.shared and c.user_id = m.uid and c.lemma_key = m.old_key and c.sense_no = m.old_sense`,
  `delete from expression_links l using lemma_move m
    where m.orphaned and l.user_id = m.uid
      and ((l.lemma_a = m.old_key and l.lemma_b = m.new_key) or (l.lemma_a = m.new_key and l.lemma_b = m.old_key)
        or ((l.lemma_a = m.old_key or l.lemma_b = m.old_key) and exists (
          select 1 from expression_links k where k.user_id = m.uid
            and k.lemma_a = case when ${NEW_IS_A} then m.new_key else ${OTHER} end
            and k.lemma_b = case when ${NEW_IS_A} then ${OTHER} else m.new_key end)))`,
  `update expression_links l set
      lemma_a = case when ${NEW_IS_A} then m.new_key else ${OTHER} end,
      lemma_b = case when ${NEW_IS_A} then ${OTHER} else m.new_key end,
      note_for_a = case when ${SWAPPED} then l.note_for_b else l.note_for_a end,
      note_for_b = case when ${SWAPPED} then l.note_for_a else l.note_for_b end,
      rank_for_a = case when ${SWAPPED} then l.rank_for_b else l.rank_for_a end,
      rank_for_b = case when ${SWAPPED} then l.rank_for_a else l.rank_for_b end
    from lemma_move m
    where m.orphaned and l.user_id = m.uid and (l.lemma_a = m.old_key or l.lemma_b = m.old_key)`,
  `delete from expression_link_checks k using lemma_move m
    where k.user_id = m.uid and (k.lemma_key = m.new_key or (m.orphaned and k.lemma_key = m.old_key))`,
  `update units u set lemma_key = m.new_key, lemma_display = m.new_display,
      sense_no = case when m.shared then 1 else m.new_sense end,
      sense_pending = m.shared and m.occupied, sense_claimed_at = null,
      content_source = m.new_source, content_updated_at = now(), sense_zh = m.new_sense_zh, updated_at = now()
    from lemma_move m
    where u.user_id = m.uid and u.id = m.unit_id
    returning ${UNIT_COLUMNS}`,
  `select shared, occupied from lemma_move`,
]

export const moveLemma = async (sql: Sql, move: LemmaMove) => {
  const results = await sql.transaction([
    ...[move.fromKey, move.toKey].sort().map(key => lockLemma(sql, move.userId, key)),
    sql.query(MOVE[0]),
    sql.query(SNAPSHOT, [
      move.userId,
      move.unitId,
      move.fromKey,
      move.toKey,
      move.toDisplay,
      move.source,
      move.senseZh,
    ]),
    ...MOVE.slice(1).map(text => sql.query(text)),
  ])
  const [unitRows, modeRows] = results.slice(-2)
  const row = unitRows[0]
  const mode = modeRows[0]
  if (!row || !mode) return null
  return { unit: toUnit(row), mode: mode.shared === true ? "leave" : mode.occupied === true ? "apart" : "move" }
}

export const joinMovedSense = async (sql: Sql, userId: string, unitId: string) => {
  const [unit] = await sql.query(
    `select lemma_key, lemma_display, sense_no, sense_zh, sentence_text from units
     where user_id = $1 and id = $2 and deleted_at is null and not sense_pending and lemma_key is not null`,
    [userId, unitId],
  )
  if (!unit) return
  const lemmaKey = String(unit.lemma_key)
  const own = Number(unit.sense_no)
  const known = await readKnown(sql, userId, lemmaKey)
  const others = { ...known, senses: known.senses.filter(sense => sense.sense_no !== own) }
  if (others.senses.length === 0) return
  const into = await pickSense(sql, userId, others, unit)
  if (into === null || !others.senses.some(sense => sense.sense_no === into)) return
  await joinSense(sql, { userId, unitId, lemmaKey, from: own, into })
}

export const joinSense = async (
  sql: Sql,
  {
    userId,
    unitId,
    lemmaKey,
    from,
    into,
  }: { userId: string; unitId: string; lemmaKey: string; from: number; into: number },
) => {
  const params = [userId, lemmaKey, from, into, unitId]
  const onlyOurs = `not exists (select 1 from units o where o.user_id = $1 and o.lemma_key = $2 and o.sense_no = $3
    and o.id <> $5 and o.deleted_at is null)
    and exists (select 1 from units o where o.user_id = $1 and o.id = $5 and o.lemma_key = $2 and o.sense_no = $3
    and o.deleted_at is null)`
  const intoExists = (table: string, kind = "") =>
    `exists (select 1 from ${table} t where t.user_id = $1${kind} and t.lemma_key = $2 and t.sense_no = $4)`
  await sql.transaction([
    lockLemma(sql, userId, lemmaKey),
    sql.query(
      `update review_attempts set sense_no = $4, updated_at = now()
       where user_id = $1 and lemma_key = $2 and sense_no = $3 and ${onlyOurs}`,
      params,
    ),
    sql.query(
      `delete from review_cards where user_id = $1 and lemma_key = $2 and sense_no = $3 and ${onlyOurs}
         and ${intoExists("review_cards")}`,
      params,
    ),
    sql.query(
      `update review_cards set sense_no = $4, row_version = row_version + 1, updated_at = now()
       where user_id = $1 and lemma_key = $2 and sense_no = $3 and ${onlyOurs}`,
      params,
    ),
    sql.query(
      `delete from learner_profile where user_id = $1 and kind = 'expression' and lemma_key = $2 and sense_no = $3
         and ${onlyOurs} and ${intoExists("learner_profile", " and t.kind = 'expression'")}`,
      params,
    ),
    sql.query(
      `update learner_profile set sense_no = $4, updated_at = now()
       where user_id = $1 and kind = 'expression' and lemma_key = $2 and sense_no = $3 and ${onlyOurs}`,
      params,
    ),
    sql.query(`${movePractise("$1::text", "$2::text", "$3::int", "$2::text", "$4::int")} and ${onlyOurs}`, params),
    sql.query(
      `update units set sense_no = $4, updated_at = now()
       where user_id = $1 and id = $5 and lemma_key = $2 and sense_no = $3 and ${onlyOurs}`,
      params,
    ),
  ])
}
