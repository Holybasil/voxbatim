import { isWeakness } from "../../shared/weakness.ts"
import { READ_ONLY, REVIEW_CARDS, type Sql, UNIT_COLUMNS, toCards, toUnit } from "./db"
import {
  type Consulted,
  type ContextLink,
  type ContextProfile,
  type ContextUnit,
  parseConsulted,
  passedOverFrom,
} from "./learner-context"
import { liveTiers } from "./mentor-overview"
import { PROMPT_VERSION } from "./mentor-prompts"
import { FUSE_CALLS_PER_DAY, utcDay } from "./model-fuse"
import type { UsageRow } from "./model-usage"
import type { Tier } from "./review-history"
import { type Analysis, type MentorMessage, isAnalysis, isExpressionList, placeExpressions } from "./sentence-analysis"
import { type ExpressionDetail, pickDetail } from "./unit-details"

export const STALE_PENDING_SECONDS = 180
export const HISTORY_TURNS = 10

export interface SentenceRef {
  userId: string
  slug: string
  sentenceText: string
}

export const toMentorMessage = (row: Record<string, unknown>, sentenceText: string): MentorMessage => {
  const body = row.body as { expressions?: unknown; basedOn?: unknown } | null
  const expressions = isExpressionList(body?.expressions) ? body.expressions : []
  const basedOn = Array.isArray(body?.basedOn) ? body.basedOn.filter(item => typeof item === "string") : []
  const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
  return {
    id: String(row.id),
    role: row.role === "assistant" ? "assistant" : "user",
    content: String(row.content),
    expressions: placeExpressions(expressions, sentenceText),
    basedOn,
    createdAt,
  }
}

export const readAnalysis = async (sql: Sql, ref: SentenceRef) => {
  const rows = await sql.query(
    "select status, body, consulted from sentence_analyses where user_id = $1 and slug = $2 and sentence_text = $3",
    [ref.userId, ref.slug, ref.sentenceText],
  )
  const row = rows[0]
  if (!row) return null
  return {
    status: String(row.status),
    body: isAnalysis(row.body) ? (row.body as Analysis) : null,
    rawBody: row.body as unknown,
    consulted: parseConsulted(row.consulted),
  }
}

export const claimAnalysis = async (sql: Sql, ref: SentenceRef, unreadableBody?: unknown) => {
  const replacing = unreadableBody !== undefined
  const rows = await sql.query(
    `insert into sentence_analyses (user_id, slug, sentence_text, status, prompt_version)
     values ($1, $2, $3, 'pending', $4)
     on conflict (user_id, slug, sentence_text) do update set
       status = 'pending', prompt_version = excluded.prompt_version, updated_at = now()
     where sentence_analyses.status = 'failed'
        or (sentence_analyses.status = 'pending'
            and sentence_analyses.updated_at < now() - make_interval(secs => $5))
        or ($6 and sentence_analyses.status = 'done'
            and coalesce(sentence_analyses.body, 'null'::jsonb) = $7::jsonb)
     returning status`,
    [
      ref.userId,
      ref.slug,
      ref.sentenceText,
      PROMPT_VERSION,
      STALE_PENDING_SECONDS,
      replacing,
      replacing ? JSON.stringify(unreadableBody) : null,
    ],
  )
  return rows.length > 0
}

export const restoreUnreadableAnalysis = (sql: Sql, ref: SentenceRef, unreadableBody: unknown) =>
  sql.query(
    `update sentence_analyses set status = 'done', body = $4::jsonb, updated_at = now()
     where user_id = $1 and slug = $2 and sentence_text = $3 and status = 'pending'`,
    [ref.userId, ref.slug, ref.sentenceText, unreadableBody === null ? null : JSON.stringify(unreadableBody)],
  )

export const finishAnalysis = (
  sql: Sql,
  ref: SentenceRef,
  body: Analysis,
  model: string,
  consulted: Consulted | null = null,
) =>
  sql.query(
    `update sentence_analyses set status = 'done', body = $4, model = $5, consulted = $6, updated_at = now()
     where user_id = $1 and slug = $2 and sentence_text = $3`,
    [ref.userId, ref.slug, ref.sentenceText, JSON.stringify(body), model, consulted ? JSON.stringify(consulted) : null],
  )

export const failAnalysis = (sql: Sql, ref: SentenceRef) =>
  sql.query(
    `update sentence_analyses set status = 'failed', updated_at = now()
     where user_id = $1 and slug = $2 and sentence_text = $3 and status = 'pending'`,
    [ref.userId, ref.slug, ref.sentenceText],
  )

export const chargeModelCall = async (sql: Sql, userId: string, day: string = utcDay(Date.now())) => {
  const rows = await sql.query(
    `insert into model_calls (user_id, day, count) values ($1, $2::date, 1)
     on conflict (user_id, day) do update set count = model_calls.count + 1
     where model_calls.count < $3
     returning count`,
    [userId, day, FUSE_CALLS_PER_DAY],
  )
  return rows.length > 0
}

export const refundModelCall = (sql: Sql, userId: string, day: string) =>
  sql.query("update model_calls set count = count - 1 where user_id = $1 and day = $2::date and count > 0", [
    userId,
    day,
  ])

export const recordModelUsage = (sql: Sql, userId: string, row: UsageRow) =>
  sql.query(
    `insert into model_usage
       (id, user_id, kind, model, stop_reason, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      crypto.randomUUID(),
      userId,
      row.kind,
      row.model,
      row.stopReason,
      row.inputTokens,
      row.outputTokens,
      row.cacheWriteTokens,
      row.cacheReadTokens,
    ],
  )

export const readMessages = async (sql: Sql, ref: SentenceRef) => {
  const rows = await sql.query(
    `select id, role, content, body, created_at from mentor_messages
     where user_id = $1 and slug = $2 and sentence_text = $3 order by created_at asc, role desc`,
    [ref.userId, ref.slug, ref.sentenceText],
  )
  return rows.map(row => toMentorMessage(row, ref.sentenceText))
}

export const insertMessage = async (
  sql: Sql,
  ref: SentenceRef,
  message: { role: "user" | "assistant"; content: string; body: unknown },
) => {
  const rows = await sql.query(
    `insert into mentor_messages (id, user_id, slug, sentence_text, role, content, body)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id, role, content, body, created_at`,
    [
      crypto.randomUUID(),
      ref.userId,
      ref.slug,
      ref.sentenceText,
      message.role,
      message.content,
      message.body === null ? null : JSON.stringify(message.body),
    ],
  )
  return toMentorMessage(rows[0], ref.sentenceText)
}

export const readUnitDetails = async (sql: Sql, userId: string): Promise<Record<string, ExpressionDetail>> => {
  const rows = await sql.query(
    `select u.id, u.selected_text, u.lemma_key, u.lemma_display, u.sentence_text, u.content_source,
       a.body as analysis,
       (select coalesce(json_agg(json_build_object('id', m.id, 'body', m.body) order by m.created_at desc), '[]'::json)
        from mentor_messages m
        where m.user_id = u.user_id and m.slug = u.slug and m.sentence_text = u.sentence_text
          and m.role = 'assistant') as replies
     from units u
     left join sentence_analyses a
       on a.user_id = u.user_id and a.slug = u.slug and a.sentence_text = u.sentence_text and a.status = 'done'
     where u.user_id = $1 and u.deleted_at is null and u.selected_text is not null`,
    [userId],
  )
  const details: Record<string, ExpressionDetail> = {}
  for (const row of rows) {
    const analysis = isAnalysis(row.analysis) ? (row.analysis as Analysis).expressions : []
    const replies = (Array.isArray(row.replies) ? row.replies : []).map(reply => {
      const { id, body } = reply as { id: unknown; body: { expressions?: unknown } | null }
      return { id: String(id), expressions: isExpressionList(body?.expressions) ? body.expressions : [] }
    })
    const detail = pickDetail(
      {
        selectedText: String(row.selected_text),
        lemmaKey: typeof row.lemma_key === "string" && row.lemma_key !== "" ? row.lemma_key : null,
        lemmaDisplay: typeof row.lemma_display === "string" && row.lemma_display !== "" ? row.lemma_display : null,
        sentenceText: String(row.sentence_text),
        contentSource: typeof row.content_source === "string" ? row.content_source : "",
      },
      analysis,
      replies,
    )
    if (detail) details[String(row.id)] = detail
  }
  return details
}

export const readSavedForSentence = async (sql: Sql, ref: SentenceRef) => {
  const rows = await sql.query(
    `select ${UNIT_COLUMNS} from units
     where user_id = $1 and slug = $2 and sentence_text = $3 and deleted_at is null and kind = 'selection'`,
    [ref.userId, ref.slug, ref.sentenceText],
  )
  return rows.map(toUnit)
}

export const readSourceBody = async (sql: Sql, userId: string, unitId: string, source: string) => {
  const rows = await sql.query(
    `select u.selected_text, u.sentence_text, u.lemma_key, u.lemma_display,
       case when $3 = '' then
         (select a.body from sentence_analyses a
          where a.user_id = u.user_id and a.slug = u.slug and a.sentence_text = u.sentence_text and a.status = 'done')
       else
         (select m.body from mentor_messages m
          where m.id = $3 and m.user_id = u.user_id and m.slug = u.slug and m.sentence_text = u.sentence_text
            and m.role = 'assistant')
       end as body
     from units u
     where u.user_id = $1 and u.id = $2 and u.deleted_at is null and u.kind = 'selection'`,
    [userId, unitId, source],
  )
  const row = rows[0]
  if (!row) return null
  const expressions = (row.body as { expressions?: unknown } | null)?.expressions
  return {
    selectedText: String(row.selected_text),
    sentenceText: String(row.sentence_text),
    lemmaKey: typeof row.lemma_key === "string" ? row.lemma_key : "",
    lemmaDisplay: typeof row.lemma_display === "string" ? row.lemma_display : "",
    expressions: isExpressionList(expressions) ? expressions : [],
  }
}

export const updateContentSource = async (
  sql: Sql,
  userId: string,
  unitId: string,
  update: { source: string; senseZh: string; lemmaDisplay: string },
) => {
  const rows = await sql.query(
    `update units set content_source = $3, content_updated_at = now(), sense_zh = $4, lemma_display = $5,
       updated_at = now()
     where user_id = $1 and id = $2 and deleted_at is null
     returning ${UNIT_COLUMNS}`,
    [userId, unitId, update.source, update.senseZh, update.lemmaDisplay],
  )
  return rows[0] ? toUnit(rows[0]) : null
}

export interface LearnerInputs {
  units: ContextUnit[]
  tiers: Map<string, Tier>
  profile: ContextProfile[]
  links: ContextLink[]
  goal: string | null
}

export const readPassedOver = async (sql: Sql, userId: string) => {
  const [shown, saved] = await sql.transaction(
    [
      sql.query(
        `select array(select e->>'lemma' from jsonb_array_elements(body->'expressions') e) as lemmas
         from sentence_analyses
         where user_id = $1 and status = 'done' and jsonb_typeof(body->'expressions') = 'array'`,
        [userId],
      ),
      sql.query(
        "select distinct lemma_key from units where user_id = $1 and deleted_at is null and lemma_key is not null",
        [userId],
      ),
    ],
    READ_ONLY,
  )
  return passedOverFrom(
    shown.map(row => (Array.isArray(row.lemmas) ? row.lemmas.map(lemma => String(lemma ?? "")) : [])),
    new Set(saved.map(row => String(row.lemma_key))),
  )
}

export const readLearnerInputs = async (sql: Sql, userId: string): Promise<LearnerInputs> => {
  const [units, cards, profile, links] = await sql.transaction(
    [
      sql.query(
        `select id, slug, sentence_text, selected_text, lemma_key, coalesce(lemma_display, selected_text) as display, sense_no,
           sense_zh, search_patterns, created_at
         from units
         where user_id = $1 and deleted_at is null and kind = 'selection' and lemma_key is not null
         order by created_at desc`,
        [userId],
      ),
      sql.query(REVIEW_CARDS, [userId]),
      sql.query(
        `select id, kind, lemma_key, sense_no, problem, weakness, confused_with, note_zh from learner_profile
         where user_id = $1 and retired_at is null and kind in ('expression', 'goal')
         order by updated_at desc`,
        [userId],
      ),
      sql.query("select lemma_a, lemma_b, relation from expression_links where user_id = $1", [userId]),
    ],
    READ_ONLY,
  )
  const contextUnits: ContextUnit[] = units.map(row => ({
    id: String(row.id),
    slug: String(row.slug),
    sentenceText: String(row.sentence_text),
    selectedText: typeof row.selected_text === "string" && row.selected_text !== "" ? row.selected_text : null,
    lemmaKey: String(row.lemma_key),
    lemmaDisplay: String(row.display),
    senseNo: Number(row.sense_no ?? 0),
    senseZh: typeof row.sense_zh === "string" && row.sense_zh !== "" ? row.sense_zh : null,
    searchPatterns: Array.isArray(row.search_patterns)
      ? row.search_patterns.filter(item => typeof item === "string")
      : [],
    createdAt: new Date(String(row.created_at)).toISOString(),
  }))
  const goal = profile.find(row => row.kind === "goal")
  return {
    units: contextUnits,
    goal: goal ? String(goal.note_zh) : null,
    tiers: liveTiers(toCards(cards), contextUnits),
    profile: profile
      .filter(row => row.kind === "expression")
      .map(row => ({
        id: String(row.id),
        kind: "expression" as const,
        lemmaKey: typeof row.lemma_key === "string" ? row.lemma_key : null,
        senseNo: row.sense_no === null ? null : Number(row.sense_no),
        problem: typeof row.problem === "string" ? row.problem : null,
        weakness: isWeakness(row.weakness) ? row.weakness : null,
        confusedWith: typeof row.confused_with === "string" ? row.confused_with : null,
        noteZh: String(row.note_zh),
      })),
    links: links.flatMap(row =>
      row.relation === "near" || row.relation === "confusable"
        ? [{ lemmaA: String(row.lemma_a), lemmaB: String(row.lemma_b), relation: row.relation }]
        : [],
    ),
  }
}
