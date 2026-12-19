import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  type Catalog,
  declaredSchema,
  normalizeDefault,
  normalizeIndexDefinition,
  normalizeType,
  parseColumn,
  schemaDifferences,
  violationsQuery,
} from "./schema-diff.ts"
import type { Statement } from "./schema.ts"

const STATEMENTS: Statement[] = [
  {
    kind: "table",
    table: "things",
    name: "things",
    sql: `CREATE TABLE IF NOT EXISTS things (
  id      text PRIMARY KEY,
  user_id text NOT NULL,
  seconds double precision NOT NULL DEFAULT -1,
  note    text,
  CONSTRAINT things_seconds CHECK (seconds BETWEEN -1 AND 10)
)`,
  },
  {
    kind: "column",
    table: "things",
    name: "at",
    sql: "ALTER TABLE things ADD COLUMN IF NOT EXISTS at timestamptz NOT NULL DEFAULT now()",
  },
  {
    kind: "index",
    table: "things",
    name: "things_by_user",
    sql: "CREATE INDEX IF NOT EXISTS things_by_user\n  ON things (user_id) WHERE note IS NULL",
  },
  {
    kind: "constraint",
    table: "things",
    name: "things_account",
    definition: "FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE",
    sql: "",
  },
]

const declared = declaredSchema(STATEMENTS)

const stored = (): Catalog => ({
  tables: new Set(["things"]),
  columns: new Map([
    ["things.id", { type: "text", notNull: true, default: null }],
    ["things.user_id", { type: "text", notNull: true, default: null }],
    ["things.seconds", { type: "double precision", notNull: true, default: "'-1'::integer" }],
    ["things.note", { type: "text", notNull: false, default: null }],
    ["things.at", { type: "timestamp with time zone", notNull: true, default: "now()" }],
  ]),
  indexes: new Map([
    [
      "things_pkey",
      { table: "things", definition: "CREATE UNIQUE INDEX things_pkey ON public.things USING btree (id)" },
    ],
    [
      "things_by_user",
      {
        table: "things",
        definition: "CREATE INDEX things_by_user ON public.things USING btree (user_id) WHERE (note IS NULL)",
      },
    ],
  ]),
  constraints: new Map([
    ["things_pkey", { table: "things", type: "p", definition: "PRIMARY KEY (id)", validated: true }],
    [
      "things_seconds",
      {
        table: "things",
        type: "c",
        definition: "CHECK (((seconds >= '-1'::integer) AND (seconds <= 10)))",
        validated: true,
      },
    ],
    [
      "things_account",
      {
        table: "things",
        type: "f",
        definition: "FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE",
        validated: true,
      },
    ],
  ]),
})

const diff = (catalog: Catalog) => schemaDifferences(catalog, declared)

describe("parseColumn", () => {
  it("reads type, nullability and default, two-word types included", () => {
    assert.deepEqual(parseColumn("seconds double precision NOT NULL DEFAULT -1,"), {
      name: "seconds",
      type: "double precision",
      notNull: true,
      default: "-1",
      primary: false,
    })
    assert.equal(parseColumn("id text PRIMARY KEY")!.notNull, true)
    assert.equal(parseColumn("at timestamptz")!.type, "timestamp with time zone")
  })
})

describe("normalizers", () => {
  it("reads Postgres' stored default and the declared one as the same", () => {
    assert.equal(normalizeDefault("''::text"), normalizeDefault("''"))
    assert.equal(normalizeDefault("'-1'::real"), normalizeDefault("-1"))
    assert.equal(normalizeDefault("now()"), "now()")
    assert.notEqual(normalizeDefault("'x'::text"), normalizeDefault("'X'"))
  })

  it("reads pg_get_indexdef's form and the declared statement as the same", () => {
    assert.equal(
      normalizeIndexDefinition(
        "CREATE UNIQUE INDEX u ON public.units USING btree (user_id, COALESCE(selected_text, ''::text))",
      ),
      normalizeIndexDefinition(
        "CREATE UNIQUE INDEX IF NOT EXISTS u\n  ON units (user_id, COALESCE(selected_text, ''))",
      ),
    )
  })

  it("names types the way format_type does", () => {
    assert.equal(normalizeType("timestamptz"), "timestamp with time zone")
    assert.equal(normalizeType("integer"), "integer")
  })
})

describe("schemaDifferences", () => {
  it("finds nothing when the stored schema matches", () => {
    assert.deepEqual(diff(stored()), [])
  })

  it("names a changed column type, nullability and default in one line", () => {
    const catalog = stored()
    catalog.columns.set("things.seconds", { type: "real", notNull: false, default: null })
    assert.deepEqual(diff(catalog), [
      "column things.seconds: stored real, nullable, default none; the schema says double precision, not null, default -1",
    ])
  })

  it("names a changed index definition", () => {
    const catalog = stored()
    catalog.indexes.set("things_by_user", {
      table: "things",
      definition: "CREATE INDEX things_by_user ON public.things USING btree (user_id)",
    })
    assert.match(diff(catalog)[0], /^index things_by_user: stored CREATE INDEX things_by_user ON public.things/)
  })

  it("names what is missing and what the schema does not declare", () => {
    const catalog = stored()
    catalog.columns.delete("things.at")
    catalog.columns.set("things.extra", { type: "text", notNull: false, default: null })
    catalog.constraints.delete("things_account")
    assert.deepEqual(diff(catalog), [
      "column things.at: missing",
      "column things.extra: not in the schema",
      "constraint things_account: missing",
    ])
  })

  it("reports a constraint that is not validated", () => {
    const catalog = stored()
    catalog.constraints.get("things_account")!.validated = false
    assert.deepEqual(diff(catalog), ["constraint things_account: not validated"])
  })
})

describe("violationsQuery", () => {
  it("counts the rows a CHECK refuses", () => {
    assert.equal(
      violationsQuery({ table: "units", definition: "CHECK (sense_no >= 1)" }),
      "select count(*)::int as n from units where not (sense_no >= 1)",
    )
  })

  it("counts the rows whose parent is missing", () => {
    assert.match(
      violationsQuery({
        table: "mentor_lessons",
        definition: "FOREIGN KEY (overview_id) REFERENCES mentor_notes(id) ON DELETE CASCADE",
      })!,
      /from mentor_lessons c\s+where c\.overview_id is not null and not exists \(select 1 from mentor_notes t where t\.id = c\.overview_id\)/,
    )
  })

  it("has nothing to count for a primary key", () => {
    assert.equal(violationsQuery({ table: "t", definition: "PRIMARY KEY (id)" }), null)
  })
})
