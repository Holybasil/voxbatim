#!/usr/bin/env node

/**
 * Apply the schema to Neon. The only thing in this repository that writes schema.
 *
 * Usage:
 *   node --env-file=.env.local scripts/db-migrate.mjs                  # create anything missing
 *   node --env-file=.env.local scripts/db-migrate.mjs --check          # report only, touch nothing
 *
 * **Safe to run twice, and to run again after stopping halfway.** Each object is created only when
 * the catalog says it is missing, and a constraint added NOT VALID is validated on the next run. Running it a
 * second time is still the way to prove it, because a statement can be re-runnable and still be
 * wrong about what it created.
 *
 * **`--check` compares definitions, not only names**: column types, nullability and defaults, index
 * definitions and constraints, each difference on one line. Nothing it reports is repaired by a
 * plain run except what is missing; a changed index or column is fixed by hand.
 *
 * **Nothing here prints the connection string, the hostname, or a driver error verbatim.** That
 * discipline lives in `lib/db-errors.mjs`, shared with `check-units.mjs` — two copies of a rule
 * about not leaking a password would have drifted.
 *
 * The driver is the HTTP one, deliberately: it is what `src/lib/db.ts` uses. It is connectionless,
 * which is the property the free plan's 100 CU-hours depends on — a persistent socket keeps the
 * compute awake.
 */
import { neon } from "@neondatabase/serverless"

import { cliArgs } from "./lib/cli-args.mjs"
import { checkDatabaseUrl, describe } from "./lib/db-errors.mjs"
import { check, migrate } from "./lib/migrate.mjs"

const { values } = cliArgs(import.meta.url, {
  check: { type: "boolean" },
})
const checkOnly = values.check ?? false

const url = process.env.DATABASE_URL
const urlProblem = checkDatabaseUrl(url, "scripts/db-migrate.mjs")
if (urlProblem) {
  console.log(urlProblem)
  process.exit(1)
}

const sql = neon(url)

try {
  const failures = checkOnly ? [] : await migrate(sql, { log: line => console.log(line) })
  for (const line of failures) console.log(line)

  const differences = await check(sql)
  if (!checkOnly && (failures.length || differences.length)) console.log("")
  for (const line of differences) console.log(line)

  if (differences.length) {
    console.log(
      checkOnly
        ? `\n${differences.length} difference(s) — run without --check to create what is missing`
        : `\n${differences.length} difference(s) remain — inspect them by hand`,
    )
  } else {
    console.log("\nschema matches")
  }
  process.exit(differences.length || failures.length ? 1 : 0)
} catch (error) {
  console.log(`failed: ${describe(error)}`)
  process.exit(1)
}
