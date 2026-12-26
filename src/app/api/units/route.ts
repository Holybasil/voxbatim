/**
 * The project's only data API. Read, save, update, delete.
 *
 * Every handler goes through `requireUser` first and nothing here reads a cookie itself — one gate,
 * one thing to review. `requireUser` also re-issues the session on the way through, which is what
 * makes the year sliding.
 *
 * **A storage failure is a 503, never a 500 and never a crash.** Nothing on the episode page fetches
 * this: playback, captions and translations must survive Neon being down untouched, and only the
 * saving UI may complain.
 */
import { after } from "next/server"

import { revisionLemma, senseOf, sourceExpression } from "@/lib/card-source"
import { UNIT_COLUMNS, db, toUnit } from "@/lib/db"
import { joinMovedSense, moveLemma } from "@/lib/lemma-move-db"
import { readSourceBody, updateContentSource } from "@/lib/mentor-db"
import { requireUser, unavailable } from "@/lib/require-user"
import { judgeSenses, lockLemma } from "@/lib/sense-db"
import { isSetUp } from "@/lib/set-up"
import { parseIdPayload, parseSourcePayload, parseUnitsPayload } from "@/lib/units-payload"

/** `session.ts`, reached through `requireUser`, uses `node:crypto`. See `/api/session`. */
export const runtime = "nodejs"
export const maxDuration = 60

/*
 * The conflict target must match `units_dedupe` in `scripts/lib/schema.ts` exactly — Postgres
 * infers the index from this expression list, and a mismatch is not a silent wrong answer but an
 * outright error ("no unique or exclusion constraint matching the ON CONFLICT specification"), which
 * the curl round-trip below catches on the first duplicate save.
 *
 * This is the third literal copy of that column list, after the schema and `unitKey` in
 * `src/lib/units-store.ts`. Unlike the other two, this one fails loudly.
 */
const CONFLICT_TARGET = "(user_id, kind, slug, sentence_text, coalesce(selected_text, ''))"

/**
 * Everything saved.
 *
 * Tombstones used to come back with it, so a client holding a stale local cache could tell "the
 * server never saw this" from "the server deleted this" before pushing its own copy up. There is no
 * local cache to be stale any more — the client keeps units in memory only, and a reload starts from
 * whatever this returns — so the extra query bought nothing and was removed.
 */
export const GET = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  try {
    const rows = await db().query(
      `select ${UNIT_COLUMNS} from units where user_id = $1 and deleted_at is null order by created_at asc`,
      [auth.userId],
    )
    return Response.json({ units: rows.map(toUnit) })
  } catch (error) {
    return unavailable("units", error)
  }
}

/**
 * Save one or many. Idempotent on the dedupe key, so a retried write cannot duplicate and the
 * first-pull merge can send a whole device's cache without checking what is already there.
 *
 * **A conflict resurrects a tombstoned row rather than inserting beside it.** Deletes are soft — two
 * devices need a tombstone or a row deleted on one reappears from the other's cache — so re-saving
 * something previously deleted has to clear `deleted_at` on the row that is already there.
 *
 * The batch is one transaction. The HTTP driver has no interactive transactions, but it does have
 * non-interactive ones, which is all an array of independent upserts needs.
 */
export const POST = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  let body: unknown = null
  try {
    body = await request.json()
  } catch {
    // Falls through to the same rejection an unusable body gets.
  }

  const units = parseUnitsPayload(body)
  if (!units) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    const sql = db()
    const lemmas = [...new Set(units.flatMap(unit => (unit.enrich ? [unit.enrich.lemmaKey] : [])))].sort()
    const results = await sql.transaction([
      ...lemmas.map(lemma => lockLemma(sql, auth.userId, lemma)),
      ...units.map(unit =>
        sql.query(
          `insert into units (id, user_id, kind, slug, selected_text, sentence_text, sentence_zh,
             lemma_key, lemma_display, pos, lexical_type, sense_zh, search_patterns,
             sense_pending, content_source, content_updated_at, created_at, updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, $9, $10, $11, $12, $13, $14::jsonb,
             $9::text is not null and (
               exists (select 1 from units o where o.user_id = $2 and o.lemma_key = $9 and o.id <> $1 and o.deleted_at is null)
               or exists (select 1 from review_cards c where c.user_id = $2 and c.lemma_key = $9)),
             $15, now(), coalesce($8::timestamptz, now()), now())
           on conflict ${CONFLICT_TARGET} do update set
             sense_no = case when excluded.lemma_key is not null and units.lemma_key is distinct from excluded.lemma_key
               then 1 else units.sense_no end,
             sense_pending = case when excluded.lemma_key is not null and units.lemma_key is distinct from excluded.lemma_key
               then excluded.sense_pending else units.sense_pending end,
             sentence_zh = excluded.sentence_zh,
             lemma_key = coalesce(excluded.lemma_key, units.lemma_key),
             lemma_display = coalesce(excluded.lemma_display, units.lemma_display),
             pos = coalesce(excluded.pos, units.pos),
             lexical_type = coalesce(excluded.lexical_type, units.lexical_type),
             sense_zh = coalesce(excluded.sense_zh, units.sense_zh),
             search_patterns = coalesce(excluded.search_patterns, units.search_patterns),
             content_source = excluded.content_source,
             content_updated_at = now(),
             deleted_at = null,
             updated_at = now()
           returning ${UNIT_COLUMNS}`,
          [
            unit.id,
            auth.userId,
            unit.kind,
            unit.slug,
            unit.selectedText,
            unit.sentenceText,
            unit.sentenceZh,
            unit.createdAt,
            unit.enrich?.lemmaKey ?? null,
            unit.enrich?.lemmaDisplay ?? null,
            unit.enrich?.pos ?? null,
            unit.enrich?.lexicalType ?? null,
            unit.enrich?.senseZh ?? null,
            unit.enrich ? JSON.stringify(unit.enrich.searchPatterns) : null,
            unit.contentSource,
          ],
        ),
      ),
    ])
    const rows = results.slice(lemmas.length)
    /*
     * The stored rows, not the posted ones. On a conflict the row that was already there wins,
     * including its id — so a client that generated a fresh id for something already saved learns
     * the real one here instead of holding a reference to a row that does not exist.
     */
    const stored = rows.flat().map(toUnit)
    const lemmaKeys = stored.flatMap(unit => (unit.kind === "selection" && unit.enrich ? [unit.enrich.lemmaKey] : []))
    if (lemmaKeys.length && isSetUp("mentor")) {
      after(() => judgeSenses(sql, auth.userId, lemmaKeys).catch(error => console.error("sense judgement:", error)))
    }
    return Response.json({ units: stored })
  } catch (error) {
    return unavailable("units", error)
  }
}

/**
 * Soft delete. A hard one resurrects on the next sync from another device's cache, because nothing
 * would be left to say the row had ever existed.
 */
export const DELETE = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  let body: unknown = null
  try {
    body = await request.json()
  } catch {
    // Falls through to the same rejection an unusable body gets.
  }

  const id = parseIdPayload(body)
  if (!id) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    const rows = await db().query(
      "update units set deleted_at = now(), updated_at = now() where user_id = $1 and id = $2 and deleted_at is null returning id",
      [auth.userId, id],
    )
    // Deleting something already gone is not an error — two devices will do exactly that.
    return Response.json({ ok: true, deleted: rows.length })
  } catch (error) {
    return unavailable("units", error)
  }
}

export const PATCH = async (request: Request) => {
  const auth = await requireUser(request)
  if (auth instanceof Response) return auth

  let body: unknown = null
  try {
    body = await request.json()
  } catch {}

  const input = parseSourcePayload(body)
  if (!input) return Response.json({ error: "unusable payload" }, { status: 400 })

  try {
    const sql = db()
    const found = await readSourceBody(sql, auth.userId, input.id, input.source)
    if (!found || found.lemmaKey === "") return Response.json({ error: "not found" }, { status: 404 })
    const expression = sourceExpression(found.selectedText, found.sentenceText, found.expressions)
    if (!expression) return Response.json({ error: "not found" }, { status: 404 })
    const lemma = revisionLemma(found, expression)
    if (lemma.lemmaKey !== found.lemmaKey) {
      const moved = await moveLemma(sql, {
        userId: auth.userId,
        unitId: input.id,
        fromKey: found.lemmaKey,
        toKey: lemma.lemmaKey,
        toDisplay: lemma.lemmaDisplay,
        source: input.source,
        senseZh: senseOf(expression),
      })
      if (!moved) return Response.json({ error: "unit changed" }, { status: 409 })
      if (isSetUp("mentor") && moved.mode === "apart") {
        after(() => joinMovedSense(sql, auth.userId, input.id).catch(error => console.error("sense judgement:", error)))
      }
      if (isSetUp("mentor") && moved.mode === "leave" && moved.unit.sensePending) {
        after(() =>
          judgeSenses(sql, auth.userId, [lemma.lemmaKey]).catch(error => console.error("sense judgement:", error)),
        )
      }
      return Response.json({ units: [moved.unit] })
    }
    const unit = await updateContentSource(sql, auth.userId, input.id, {
      source: input.source,
      senseZh: senseOf(expression),
      lemmaDisplay: lemma.lemmaDisplay,
    })
    if (!unit) return Response.json({ error: "not found" }, { status: 404 })
    return Response.json({ units: [unit] })
  } catch (error) {
    return unavailable("units", error)
  }
}
