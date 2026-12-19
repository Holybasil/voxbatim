#!/usr/bin/env node

/**
 * A copy of everything readers made, as JSON on stdout.
 *
 *   node --env-file=.env.local scripts/export-db.ts --json > backup.json
 *
 * Read-only: one select per table through `exportRowsQuery`, which leaves tombstoned units out. A
 * table that has not been created yet is listed under `missing` instead of failing the export.
 */
import { neon } from "@neondatabase/serverless"

import { checkDatabaseUrl, describe } from "./lib/db-errors.ts"
import { EXPORTED_TABLES, UNDEFINED_TABLE, exportRowsQuery } from "./lib/unit-anchors.ts"

const fail = message => {
  console.error(message)
  process.exit(1)
}

if (!process.argv.includes("--json"))
  fail("usage: node --env-file=.env.local scripts/export-db.ts --json > backup.json")

const url = process.env.DATABASE_URL
const urlProblem = checkDatabaseUrl(url, "scripts/export-db.ts")
if (urlProblem) fail(urlProblem)

const sql = neon(url!)
const tables: Record<string, unknown[]> = {}
const missing: string[] = []

for (const table of EXPORTED_TABLES) {
  const { text, params } = exportRowsQuery(table)
  try {
    tables[table] = await sql.query(text, params)
  } catch (error) {
    if ((error as { code?: string } | null)?.code === UNDEFINED_TABLE) missing.push(table)
    else fail(`failed reading ${table}: ${describe(error)}`)
  }
}

console.log(JSON.stringify({ exportedAt: new Date().toISOString(), tables, missing }, null, 2))
for (const table of EXPORTED_TABLES) {
  if (tables[table]) console.error(`${table}: ${tables[table].length} row(s)`)
}
if (missing.length) console.error(`not created yet: ${missing.join(", ")}`)
