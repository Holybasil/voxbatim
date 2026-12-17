/**
 * Does a saved unit's anchor still resolve against an episode's captions?
 *
 * Pure: no network, no filesystem, no environment. The SQL below is a string and the mapping is a
 * function of a row — the client that sends one lives in `scripts/check-units.mjs` and
 * `scripts/resplit.mjs`, which is what keeps this testable offline.
 *
 * **Why this exists at all.** A unit is anchored by its host sentence's exact text — never a
 * timestamp — so re-splitting a transcript leaves unchanged sentences anchored and turns the changed
 * ones into orphans. `index.zh.json` and `index.words.json` are keyed the same way and
 * `episode-data.test.mjs` guards both, because they live in the repository. Units live in Neon and
 * structurally cannot be covered by a test here, which left the check written down in CLAUDE.md as a
 * manual step and implemented nowhere. This is the implementation.
 *
 * **An orphan is silent in all four directions** — the collection card renders from the unit's own
 * snapshot, its Listen link no-ops, the caption's bookmark reads *unsaved* so a second press stores a
 * duplicate, and nothing logs anything. Nothing else will ever tell you.
 */
/**
 * What a checker reads. **Not a fourth copy of the dedupe key** — `units_dedupe` in
 * `scripts/lib/schema.mjs`, `unitKey` in `src/lib/units-store.ts` and `CONFLICT_TARGET` in
 * `src/app/api/units/route.ts` are the three that must agree, because a disagreement between them
 * writes duplicate rows. This list only reads: getting it wrong crashes on a missing field rather
 * than corrupting anything.
 */
import { locateNote } from "../../shared/note-lines.ts"
import { isWithinSentence } from "../../shared/selection.ts"

export const UNIT_ANCHOR_COLUMNS =
  "id, user_id, kind, slug, selected_text, sentence_text, sentence_zh, lemma_key, lemma_display, sense_no, sense_zh, search_patterns, content_updated_at, created_at"

/**
 * The units worth checking, oldest first.
 *
 * **`deleted_at is null` is the load-bearing half.** A tombstone keeps occupying its dedupe key on
 * purpose, so re-saving a deleted expression revives the row instead of inserting beside it. Reading
 * tombstones back would report long-forgotten expressions as orphans — noise that teaches you to
 * ignore the report, which is worse than not having one.
 *
 * `slugs` empty means every episode. `accounts` names whose units to read, or is `null` for every
 * account's; it has no default, so a reader that should see one account's saves cannot forget to say
 * so. Both are passed as array parameters rather than interpolated.
 *
 * @param {string[]} slugs
 * @param {string[] | null} accounts
 * @returns {{text: string, params: unknown[]}}
 */
export const unitsQuery = (slugs, accounts) => {
  if (accounts === undefined) throw new Error("unitsQuery: name the accounts, or pass null for every account")
  const params = []
  const slugFilter = slugs?.length ? ` and slug = any($${params.push(slugs)})` : ""
  const accountFilter = accounts === null ? "" : ` and user_id = any($${params.push(accounts)})`
  return {
    text: `select ${UNIT_ANCHOR_COLUMNS} from units where deleted_at is null${slugFilter}${accountFilter} order by slug, created_at`,
    params,
  }
}

/**
 * A row as the shape the checks want. Mirrors `toUnit` in `src/lib/db.ts` for the columns it shares,
 * and is duplicated for the same reason the two `splitWords` are — a `.mjs` importing from `src/`
 * would drag it into `next build`'s typecheck. Drift here is loud: a renamed column arrives as
 * `undefined` and every unit reports as an orphan on the first run.
 */
export const toAnchorUnit = row => ({
  id: String(row.id),
  kind: String(row.kind),
  slug: String(row.slug),
  selectedText: row.selected_text === null || row.selected_text === undefined ? null : String(row.selected_text),
  sentenceText: String(row.sentence_text),
  sentenceZh: row.sentence_zh === null || row.sentence_zh === undefined ? null : String(row.sentence_zh),
})

/**
 * Where a lost sentence's text now lives, if anywhere.
 *
 * A re-split is a re-partition: joining the new lines reproduces joining the old ones byte for byte
 * (`resplit.mjs` refuses to write otherwise). So an orphaned `sentenceText` is still a substring of
 * the joined transcript — it has simply stopped being a whole row. Finding the rows it spans turns
 * "this is broken" into "this is broken, and here is what it became", which is the difference between
 * a report you can act on and one you cannot: after the fact, the original line is gone.
 *
 * Every occurrence is returned, not the first. A sentence whose text repeats another's has more than
 * one possible home and a human has to pick — the same ambiguity that makes such lines ineligible for
 * `index.words.json`.
 *
 * @param {string} sentenceText
 * @param {{text: string}[]} rows
 * @returns {{at: number, rows: string[]}[]}
 */
export const findCandidateHosts = (sentenceText, rows) => {
  if (!sentenceText || !rows.length) return []

  /* Char offsets of each row inside the joined transcript, accounting for the joining space. */
  const spans = []
  let offset = 0
  for (const row of rows) {
    spans.push({ from: offset, to: offset + row.text.length, text: row.text })
    offset += row.text.length + 1
  }
  const joined = rows.map(row => row.text).join(" ")

  const found = []
  for (let at = joined.indexOf(sentenceText); at !== -1; at = joined.indexOf(sentenceText, at + 1)) {
    const end = at + sentenceText.length
    found.push({ at, rows: spans.filter(span => span.from < end && span.to > at).map(span => span.text) })
  }
  return found
}

/**
 * Everything wrong with one unit, as a list. Empty means the anchor resolves.
 *
 * **Two independent facts, reported separately.** "The host sentence is gone from the episode" and
 * "the stored selection is not inside its stored sentence" have different causes — the first is a
 * transcript that moved under the unit, the second is a row that should never have been written — and
 * collapsing them into one status would hide whichever came second.
 *
 * The host test is **exact string equality against a whole row**, not `includes`. `sentenceText` is
 * the host sentence verbatim as it appears in `index.csv`; a substring test would pass for a unit
 * whose line has since been split in two, which is exactly the case this exists to catch.
 *
 * @param {{sentenceText: string, selectedText: string|null}} unit
 * @param {{text: string}[]} rows
 * @returns {({kind: "orphaned", candidates: {at: number, rows: string[]}[]} | {kind: "selection-not-in-sentence"})[]}
 */
export const checkAnchor = (unit, rows) => {
  const problems = []

  if (!rows.some(row => row.text === unit.sentenceText)) {
    problems.push({ kind: "orphaned", candidates: findCandidateHosts(unit.sentenceText, rows) })
  }

  if (unit.selectedText !== null && !isWithinSentence(unit.selectedText, unit.sentenceText)) {
    problems.push({ kind: "selection-not-in-sentence" })
  }

  return problems
}

export const ANCHORED_TABLES = ["review_attempts", "sentence_analyses", "mentor_messages"]

const ANCHORED_SELECT = {
  review_attempts:
    "select id, slug, sentence_text from review_attempts where source in ('own', 'library') and slug is not null and sentence_text <> ''",
  sentence_analyses: "select null as id, slug, sentence_text from sentence_analyses where true",
  mentor_messages: "select min(id) as id, slug, sentence_text from mentor_messages where true",
}

const ANCHORED_TAIL = {
  review_attempts: " order by slug, created_at",
  sentence_analyses: " order by slug, created_at",
  mentor_messages: " group by slug, sentence_text order by slug",
}

/**
 * @param {string} table
 * @param {string[]} slugs
 * @returns {{text: string, params: unknown[]}}
 */
export const anchoredRowsQuery = (table, slugs = []) => {
  if (!ANCHORED_TABLES.includes(table)) throw new Error(`not an anchored table: ${table}`)
  return slugs.length
    ? { text: `${ANCHORED_SELECT[table]} and slug = any($1)${ANCHORED_TAIL[table]}`, params: [slugs] }
    : { text: `${ANCHORED_SELECT[table]}${ANCHORED_TAIL[table]}`, params: [] }
}

export const toAnchoredRow = (table, row) => ({
  table,
  id: row.id === null || row.id === undefined ? null : String(row.id),
  slug: String(row.slug),
  sentenceText: String(row.sentence_text),
})

export const UNDEFINED_TABLE = "42P01"

export const EXPORTED_TABLES = [
  "accounts",
  "account_identities",
  "units",
  "episode_completions",
  "episode_listening",
  "review_cards",
  "review_attempts",
  "mentor_notes",
  "mentor_messages",
  "sentence_analyses",
  "expression_links",
  "learner_profile",
  "mentor_lessons",
  "mentor_sessions",
  "mentor_chat_messages",
  "mentor_practice_attempts",
  "knowledge_notes",
  "shadow_attempts",
]

const SOFT_DELETED = new Set(["units", "knowledge_notes"])

export const exportRowsQuery = table => {
  if (!EXPORTED_TABLES.includes(table)) throw new Error(`not an exported table: ${table}`)
  return { text: `select * from ${table}${SOFT_DELETED.has(table) ? " where deleted_at is null" : ""}`, params: [] }
}

export const NOTE_ANCHOR_COLUMNS = "id, slug, first_occurrence, lines"

/**
 * @param {string[]} slugs
 * @returns {{text: string, params: unknown[]}}
 */
export const notesQuery = (slugs = []) =>
  slugs.length
    ? {
        text: `select ${NOTE_ANCHOR_COLUMNS} from knowledge_notes where deleted_at is null and slug = any($1) order by slug, created_at`,
        params: [slugs],
      }
    : {
        text: `select ${NOTE_ANCHOR_COLUMNS} from knowledge_notes where deleted_at is null order by slug, created_at`,
        params: [],
      }

export const toAnchorNote = row => ({
  id: String(row.id),
  slug: String(row.slug),
  firstOccurrence: Number.isInteger(row.first_occurrence) ? row.first_occurrence : 0,
  texts: (Array.isArray(row.lines) ? row.lines : []).map(line => String(line?.text ?? "")),
})

/**
 * @param {{texts: string[], firstOccurrence: number}} note
 * @param {{text: string}[]} rows
 * @returns {"first-gone" | "last-gone" | "apart" | null}
 */
export const checkNote = (note, rows) => {
  if (locateNote(rows, note)) return null
  if (!rows.some(row => row.text === note.texts[0])) return "first-gone"
  if (!rows.some(row => row.text === note.texts[note.texts.length - 1])) return "last-gone"
  return "apart"
}

export const NOTE_PROBLEMS = {
  "first-gone": "its first line is no longer in the captions",
  "last-gone": "its last line is no longer in the captions",
  apart: "its last line is no longer close enough after its first",
}

export const notesLostBy = (notes, before, after) =>
  notes.filter(note => checkNote(note, before) === null && checkNote(note, after) !== null)
