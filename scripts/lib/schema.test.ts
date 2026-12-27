/**
 * What this file locks down.
 *
 * The DDL is data, so most of it cannot be wrong in an interesting way. Three things can:
 *
 * 1. **Re-runnability.** `scripts/db-migrate.ts` is specified as safe to run twice. That property
 *    lives entirely in every statement carrying IF NOT EXISTS — lose it on one statement and the
 *    second run fails halfway through, having already applied the earlier ones.
 *
 * 2. **The dedupe index.** It must match `unitKey` in `src/lib/units-store.ts` character for
 *    character, COALESCE included, or the migration writes duplicate rows and nothing reports it.
 *    The client side of the same invariant is pinned in `src/lib/units-store.test.ts` (see the
 *    `unitKey` describe block).
 *
 *    **These are two independent literal anchors, not one shared constant.** A shared constant would
 *    make vitest import across into `scripts/`, which CLAUDE.md forbids. The cost is honest: editing both sides at once still passes.
 *    What this buys is that editing one side fails a test that names the other file.
 *
 * 3. **Columns an index references but the table does not have.** Postgres only reports that at
 *    migration time, against a live database. Here it is caught offline.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { ACCOUNT_TABLES, STATEMENTS, normalizeConstraintDefinition } from "./schema.ts"
import type { SchemaKind } from "./schema.ts"

/** The column list of `units_dedupe`, verbatim. Its counterpart is `unitKey` in
 * `src/lib/units-store.ts`, pinned by the `unitKey` tests in `src/lib/units-store.test.ts`. */
const DEDUPE_COLUMNS = "(user_id, kind, slug, sentence_text, COALESCE(selected_text, ''))"

/** Which columns each index reads, stated rather than parsed — a regex over SQL would be the least
 * trustworthy thing in the file, and this list is six lines long. */
const INDEX_COLUMNS = {
  units_dedupe: ["user_id", "kind", "slug", "sentence_text", "selected_text"],
  units_by_lemma: ["user_id", "lemma_key", "deleted_at"],
  episode_progress_key: ["user_id", "slug"],
  episode_completions_key: ["user_id", "slug"],
  episode_listening_by_time: ["user_id", "listened_at"],
  expression_links_key: ["user_id", "lemma_a", "lemma_b"],
  expression_link_checks_key: ["user_id", "lemma_key"],
  review_cards_key: ["user_id", "lemma_key", "sense_no"],
  review_attempts_by_card: ["user_id", "lemma_key", "sense_no", "applied_at"],
  review_attempts_by_session: ["user_id", "session_id"],
  mentor_notes_session_summary_key: ["user_id", "kind", "period"],
  mentor_notes_day_plan_key: ["user_id", "kind", "period"],
  mentor_notes_profile_build_key: ["user_id", "kind", "period"],
  mentor_notes_overview_key: ["user_id", "kind", "period"],
  mentor_notes_day_summary_key: ["user_id", "kind", "period"],
  learner_profile_expression_key: ["user_id", "lemma_key", "sense_no", "kind"],
  learner_profile_goal_key: ["user_id", "kind", "retired_at"],
  mentor_lessons_key: ["overview_id", "profile_id"],
  mentor_chat_messages_by_session: ["user_id", "session_id", "created_at"],
  mentor_practice_attempts_key: ["lesson_id", "question_id"],
  mentor_practice_attempts_by_time: ["user_id", "answered_at"],
  push_subscriptions_endpoint_key: ["endpoint"],
  push_subscriptions_by_user: ["user_id"],
  shadow_attempts_by_time: ["user_id", "created_at"],
  shadow_originals_key: ["slug", "sentence_text"],
  model_usage_by_time: ["created_at"],
  account_identities_by_account: ["account_id"],
}

const byName = (name: string, kind?: SchemaKind) =>
  STATEMENTS.find(statement => statement.name === name && (kind === undefined || statement.kind === kind))

const tableFor = (name: string) => STATEMENTS.find(statement => statement.kind === "table" && statement.table === name)

/**
 * The column names declared by the CREATE TABLE body.
 *
 * One column per line and no table-level constraints, which is how the statement is written. A
 * shape this parse cannot read is a shape that should not be introduced without revisiting it.
 */
const tableColumns = (sql: string) => {
  const body = sql.slice(sql.indexOf("(") + 1, sql.lastIndexOf(")"))
  return body
    .split("\n")
    .map(line => line.trim())
    .filter(line => line !== "" && !line.startsWith("--"))
    .map(line => line.split(/\s+/)[0])
    .filter(word => /^[a-z_]+$/.test(word))
}

describe("STATEMENTS", () => {
  it("creates each table before any index that sits on it", () => {
    // The runner applies these in order, so an index ahead of its table fails the first migration.
    const seen = new Set()
    for (const statement of STATEMENTS) {
      if (statement.kind === "table") seen.add(statement.table)
      else assert.ok(seen.has(statement.table), `${statement.name} is applied before ${statement.table} exists`)
    }
  })

  it("says which table every object belongs to, so nothing has to parse the SQL to find out", () => {
    // db-migrate.ts --check groups by this; without it, a second table's objects go unverified.
    for (const { name, table } of STATEMENTS) {
      assert.match(table ?? "", /^[a-z_]+$/, `${name} declares no table`)
    }
  })

  it("names every object, uniquely within its kind, so --check can look each one up", () => {
    const names = STATEMENTS.map(statement => `${statement.kind} ${statement.table}.${statement.name}`)
    for (const { name } of STATEMENTS) assert.match(name, /^[a-z_]+$/)
    assert.equal(new Set(names).size, names.length)
  })

  it("names a promoted primary key after the unique index it takes over", () => {
    for (const { name, definition } of STATEMENTS.filter(
      s => s.kind === "constraint" && /^PRIMARY KEY/.test(s.definition!),
    )) {
      if (name.endsWith("_pkey")) continue
      assert.ok(byName(name, "index"), `${name} has no index to promote`)
      assert.match(byName(name, "index")!.sql, /CREATE UNIQUE INDEX/, definition)
    }
  })

  it("puts each object's own name in its statement", () => {
    for (const { name, sql } of STATEMENTS) {
      assert.ok(sql.includes(name), `${name} is not named by its own SQL`)
    }
  })

  // Lose this on one statement and the second run fails after the earlier ones already applied.
  it("is re-runnable: every statement but a constraint carries IF NOT EXISTS", () => {
    for (const { name, sql } of STATEMENTS.filter(statement => statement.kind !== "constraint")) {
      assert.ok(sql.includes("IF NOT EXISTS"), `${name} would fail on a second run`)
    }
  })

  it("declares only kinds --check knows how to verify", () => {
    for (const { name, kind } of STATEMENTS) {
      assert.ok(["table", "index", "column", "constraint"].includes(kind), `${name} has an unknown kind: ${kind}`)
    }
  })

  it("adds every column to a table declared earlier, re-runnably", () => {
    const seen = new Set()
    for (const statement of STATEMENTS) {
      if (statement.kind === "table") seen.add(statement.table)
      if (statement.kind !== "column") continue
      assert.ok(seen.has(statement.table), `${statement.name} is added before ${statement.table} exists`)
      assert.match(
        statement.sql,
        new RegExp(`^ALTER TABLE ${statement.table} ADD COLUMN IF NOT EXISTS ${statement.name} `),
      )
    }
  })

  it("gives every added column a default or lets it be null, so existing rows need no backfill", () => {
    for (const { name, sql } of STATEMENTS.filter(statement => statement.kind === "column")) {
      assert.ok(/NOT NULL DEFAULT /.test(sql) || !/NOT NULL/.test(sql), `${name} needs a backfill`)
    }
  })
})

describe("constraints", () => {
  const constraints = STATEMENTS.filter(statement => statement.kind === "constraint")

  it("adds exactly the declared definition, so the runner compares what it applies", () => {
    for (const { name, table, definition, sql } of constraints.filter(c => !/^PRIMARY KEY/.test(c.definition!))) {
      assert.equal(sql, `ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition}`)
    }
  })

  it("is written the same way by its table's CREATE TABLE when the table declares it too", () => {
    for (const { name, table, definition } of constraints) {
      const sql = tableFor(table)!.sql
      if (sql.includes(`CONSTRAINT ${name} `)) assert.ok(sql.includes(`CONSTRAINT ${name} ${definition}`), name)
    }
  })

  it("ties every account-owned table to accounts, deleting with the account", () => {
    for (const table of ACCOUNT_TABLES) {
      const { definition } = byName(`${table}_account`, "constraint")!
      assert.equal(definition, "FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE")
      assert.ok(tableColumns(tableFor(table)!.sql).includes("user_id"), table)
    }
  })

  it("lists every declared table with a user_id as account-owned, and the shared cache as not", () => {
    const owned = STATEMENTS.filter(s => s.kind === "table" && tableColumns(s.sql).includes("user_id")).map(
      s => s.table,
    )
    assert.deepEqual([...owned].sort(), [...ACCOUNT_TABLES].sort())
    assert.ok(!ACCOUNT_TABLES.includes("shadow_originals"))
  })

  it("keeps a lesson only while its overview exists", () => {
    assert.equal(
      byName("mentor_lessons_overview", "constraint")!.definition,
      "FOREIGN KEY (overview_id) REFERENCES mentor_notes(id) ON DELETE CASCADE",
    )
  })

  it("lets mentor_notes hold the morning's profile build and overview", () => {
    const definition = byName("mentor_notes_kind")!.definition!
    for (const kind of ["session_summary", "daily_plan", "profile_build", "mentor_overview", "day_summary"]) {
      assert.ok(definition.includes(`'${kind}'`), kind)
    }
    assert.ok(!definition.includes("'weakness'"))
  })
})

describe("learner profile", () => {
  it("holds expressions, retired patterns, the goal, pronunciation and habits", () => {
    const definition = byName("learner_profile_kind")!.definition!
    for (const kind of ["expression", "pattern", "goal", "pronunciation", "habit"]) {
      assert.ok(definition.includes(`'${kind}'`), kind)
    }
  })

  it("allows the six weaknesses and nothing else", () => {
    const definition = byName("learner_profile_weakness")!.definition!
    for (const weakness of ["literal", "confusion", "context", "nuance", "usage", "not_remembered"]) {
      assert.ok(definition.includes(`'${weakness}'`), weakness)
    }
    assert.equal(definition.match(/'[a-z_]+'/g)!.length, 6)
  })

  it("adds the weakness and confused-with columns before the check that reads them", () => {
    const order = STATEMENTS.map(statement => statement.name)
    for (const column of ["weakness", "confused_with"]) {
      assert.equal(byName(column)!.table, "learner_profile")
      assert.ok(tableColumns(tableFor("learner_profile")!.sql).includes(column), column)
    }
    assert.ok(order.indexOf("weakness") < order.indexOf("learner_profile_weakness"))
  })
})

describe("expression links", () => {
  it("allows the four relations and nothing else", () => {
    const definition = byName("expression_links_relation")!.definition!
    for (const relation of ["near", "related", "confusable", "contrast"]) {
      assert.ok(definition.includes(`'${relation}'`), relation)
    }
    assert.equal(definition.match(/'[a-z]+'/g)!.length, 4)
  })

  it("keeps a note and a rank for each side of a pair", () => {
    for (const column of ["note_for_a", "note_for_b", "rank_for_a", "rank_for_b"]) {
      assert.equal(byName(column)!.table, "expression_links")
    }
  })

  it("marks an expression as looked at once per person", () => {
    assert.match(byName("expression_link_checks_key")!.sql, /CREATE UNIQUE INDEX[\s\S]*\(user_id, lemma_key\)/)
  })
})

describe("normalizeConstraintDefinition", () => {
  it("reads the declared IN list and Postgres' stored ANY (ARRAY[…]) as the same thing", () => {
    assert.equal(
      normalizeConstraintDefinition("CHECK (kind IN ('a', 'b'))"),
      normalizeConstraintDefinition("CHECK ((kind = ANY (ARRAY['a'::text, 'b'::text])))"),
    )
  })

  it("tells a longer list from a shorter one", () => {
    assert.notEqual(
      normalizeConstraintDefinition("CHECK (kind IN ('a', 'b', 'c'))"),
      normalizeConstraintDefinition("CHECK ((kind = ANY (ARRAY['a'::text, 'b'::text])))"),
    )
  })

  it("keeps quoted literals exactly, spaces and case included", () => {
    assert.notEqual(
      normalizeConstraintDefinition("CHECK (x IN ('A b'))"),
      normalizeConstraintDefinition("CHECK (x IN ('ab'))"),
    )
  })
})

describe("mentor tables", () => {
  it("keeps one active goal per person, and one entry per expression", () => {
    assert.match(byName("learner_profile_goal_key")!.sql, /UNIQUE[\s\S]*WHERE kind = 'goal' AND retired_at IS NULL/)
    assert.match(
      byName("learner_profile_expression_key")!.sql,
      /UNIQUE[\s\S]*\(user_id, lemma_key, sense_no\) WHERE kind = 'expression'/,
    )
  })

  it("records only the first answer to a practice question", () => {
    assert.match(byName("mentor_practice_attempts_key")!.sql, /UNIQUE[\s\S]*\(lesson_id, question_id\)/)
  })

  it("stamps a practice answer with the server's clock", () => {
    assert.match(byName("mentor_practice_attempts")!.sql, /answered_at\s+timestamptz NOT NULL DEFAULT now\(\)/)
  })

  it("keeps one profile build, one overview and one day record per person per day, so a re-run replaces it", () => {
    for (const kind of ["profile_build", "overview", "day_summary"]) {
      assert.match(byName(`mentor_notes_${kind}_key`)!.sql, /CREATE UNIQUE INDEX[\s\S]*\(user_id, kind, period\)/)
    }
  })
})

describe("review tables", () => {
  it("keys a review card by lemma and sense, uniquely", () => {
    assert.match(byName("review_cards_key")!.sql, /CREATE UNIQUE INDEX[\s\S]*\(user_id, lemma_key, sense_no\)/)
  })

  it("never lets a reviewer write a grade the scheduler cannot take", () => {
    const sql = byName("review_attempts")!.sql
    assert.match(sql, /grade BETWEEN 1 AND 4/)
    assert.match(sql, /mentor_grade BETWEEN 1 AND 3/)
    assert.match(sql, /grade_by IN \('mentor', 'machine', 'user'\)/)
  })

  it("keys a day's summary and plan", () => {
    assert.match(
      byName("mentor_notes_session_summary_key")!.sql,
      /CREATE UNIQUE INDEX[\s\S]*WHERE kind = 'session_summary'$/,
    )
    assert.match(byName("mentor_notes_day_plan_key")!.sql, /CREATE UNIQUE INDEX[\s\S]*WHERE kind = 'daily_plan'$/)
  })
})

describe("shadow tables", () => {
  it("keeps shadowing out of review_attempts, in a table of its own", () => {
    const columns = tableColumns(tableFor("shadow_attempts")!.sql)
    for (const column of ["user_id", "slug", "sentence_text", "score", "words", "audio_ms", "raw"]) {
      assert.ok(columns.includes(column), `shadow_attempts is missing ${column}`)
    }
  })

  it("scores each caption line's original once, keyed by its text", () => {
    assert.match(byName("shadow_originals_key")!.sql, /CREATE UNIQUE INDEX[\s\S]*\(slug, sentence_text\)/)
  })
})

describe("model_usage", () => {
  it("keeps every token count of a call, apart from model_calls' daily count", () => {
    const columns = tableColumns(tableFor("model_usage")!.sql)
    for (const column of [
      "user_id",
      "kind",
      "model",
      "stop_reason",
      "input_tokens",
      "output_tokens",
      "cache_write_tokens",
      "cache_read_tokens",
      "created_at",
    ]) {
      assert.ok(columns.includes(column), `model_usage is missing ${column}`)
    }
    for (const column of ["setup_ms", "first_text_ms", "first_visible_ms"])
      assert.equal(byName(column)?.table, "model_usage")
  })
})

describe("units_dedupe", () => {
  /*
   * The reason this file exists. `unitKey` builds
   *   [kind, slug, sentenceText, selectedText ?? ""].join(NUL)
   * and the index adds user_id, which is a constant under the passphrase scheme. Order and
   * COALESCE have to agree or the migration writes duplicates silently.
   */
  it("indexes exactly the columns unitKey derives from, in the same order", () => {
    assert.ok(byName("units_dedupe")!.sql.includes(DEDUPE_COLUMNS))
  })

  it("is unique — the dedupe is the database's job, not only the client's", () => {
    assert.match(byName("units_dedupe")!.sql, /CREATE UNIQUE INDEX/)
  })

  // A tombstoned row still occupies its key. Making this partial on deleted_at IS NULL would let a
  // re-save insert a second row alongside the tombstone, and the collection would show one entry
  // while the table held two.
  it("covers tombstones too, so a re-save updates rather than duplicates", () => {
    assert.ok(!byName("units_dedupe")!.sql.includes("WHERE"))
  })
})

describe("the query indexes", () => {
  const partial = ["units_by_lemma"]

  it("skips tombstones — every read path filters them out anyway", () => {
    for (const name of partial) {
      assert.ok(byName(name)!.sql.includes("WHERE deleted_at IS NULL"), `${name} is not partial`)
    }
  })
})

describe("index columns against their table", () => {
  // Postgres only reports this against a live database, at migration time. Catch it offline.
  it("references no column its own table does not declare", () => {
    for (const [index, columns] of Object.entries(INDEX_COLUMNS)) {
      const owner = byName(index, "index")!.table
      const declared = new Set(tableColumns(tableFor(owner)!.sql))
      for (const column of columns) {
        assert.ok(declared.has(column), `${index} reads ${column}, which ${owner} does not have`)
      }
    }
  })

  it("declares the lemma and sense columns an analysis writes", () => {
    const declared = new Set(tableColumns(tableFor("units")!.sql))
    for (const column of ["lemma_key", "lemma_display", "pos", "lexical_type", "sense_zh"]) {
      assert.ok(declared.has(column), `units is missing ${column}`)
    }
  })

  it("declares deleted_at — two devices need a tombstone, not a hard delete", () => {
    assert.ok(tableColumns(tableFor("units")!.sql).includes("deleted_at"))
  })
})

describe("episode_progress", () => {
  /*
   * Deliberately unlike units. Progress is last-write-wins: two devices playing the same episode
   * disagree constantly and the newer position is simply right, so there is nothing for a tombstone
   * to protect. A unit is something someone made and needs one; this does not.
   */
  it("carries no tombstone, because progress has nothing to resurrect", () => {
    assert.ok(!tableColumns(tableFor("episode_progress")!.sql).includes("deleted_at"))
  })

  it("stores the duration alongside the position", () => {
    // The list JSON carries only a display string ("25m"). Parsing that back into seconds would be
    // inventing precision that was already thrown away, so the writer stores what it measured.
    const declared = tableColumns(tableFor("episode_progress")!.sql)
    assert.ok(declared.includes("position_seconds"))
    assert.ok(declared.includes("duration_seconds"))
  })

  it("is unique per person per episode, so resume is never ambiguous", () => {
    assert.match(byName("episode_progress_key")!.sql, /CREATE UNIQUE INDEX/)
  })

  it("holds no completion of its own — a position is state, a completion is an event", () => {
    const declared = tableColumns(tableFor("episode_progress")!.sql)
    assert.ok(!declared.includes("finished_at"), "episode_progress has grown a finished_at column")
  })
})

describe("episode_completions", () => {
  it("is unique per person per episode, so a second press cannot overwrite the first", () => {
    assert.match(byName("episode_completions_key")!.sql, /CREATE UNIQUE INDEX/)
  })

  it("stamps a time, and refuses a row without one", () => {
    const sql = byName("episode_completions")!.sql
    assert.match(sql, /finished_at\s+timestamptz NOT NULL/)
  })

  it("defaults that time to the server's clock", () => {
    assert.match(byName("episode_completions")!.sql, /finished_at[^\n]*DEFAULT now\(\)/)
  })

  it("carries nothing but who, which episode, and when", () => {
    const declared = tableColumns(tableFor("episode_completions")!.sql)
    assert.deepEqual(declared, ["user_id", "slug", "finished_at"])
  })

  it("carries no tombstone — an undone mark is a mark that should not exist", () => {
    assert.ok(!tableColumns(tableFor("episode_completions")!.sql).includes("deleted_at"))
  })
})

describe("episode_listening", () => {
  it("carries nothing but who, which episode, how long, and when", () => {
    assert.deepEqual(tableColumns(tableFor("episode_listening")!.sql), ["user_id", "slug", "seconds", "listened_at"])
  })

  it("defaults that time to the server's clock", () => {
    assert.match(byName("episode_listening")!.sql, /listened_at\s+timestamptz NOT NULL DEFAULT now\(\)/)
  })

  it("has no unique index, so a second write is a second row rather than a conflict", () => {
    const indexes = STATEMENTS.filter(
      statement => statement.kind === "index" && statement.table === "episode_listening",
    )
    assert.ok(indexes.length > 0)
    for (const { name, sql } of indexes) assert.ok(!/UNIQUE/.test(sql), `${name} is unique`)
  })

  it("carries no tombstone", () => {
    assert.ok(!tableColumns(tableFor("episode_listening")!.sql).includes("deleted_at"))
  })
})
