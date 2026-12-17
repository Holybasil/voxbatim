#!/usr/bin/env node

/**
 * Delete one account and everything it owns. Lists only, unless told the total it listed.
 *
 *   node --env-file=.env.local scripts/delete-account.mjs <account id>                   # list, delete nothing
 *   node --env-file=.env.local scripts/delete-account.mjs <account id> --confirm <rows>  # delete
 *
 * `<rows>` is the total the listing printed. The delete runs only while the account still owns
 * exactly that many rows, so a save made in between makes it refuse instead of taking more than was
 * shown. Needs the schema from `db-migrate.mjs`. Shared caches that belong to no account, such as
 * `shadow_originals`, are not touched.
 */
import { neon } from "@neondatabase/serverless"

import { deleteAccount, listAccountRows } from "./lib/account-delete.mjs"
import { cliArgs } from "./lib/cli-args.mjs"
import { checkDatabaseUrl, describe } from "./lib/db-errors.mjs"

const { values, positionals } = cliArgs(import.meta.url, { confirm: { type: "string" } }, { allowPositionals: true })
const fail = message => {
  console.log(message)
  process.exit(1)
}
if (positionals.length !== 1) fail("usage: scripts/delete-account.mjs <account id> [--confirm <rows>]")
const [accountId] = positionals
const confirm = values.confirm === undefined ? null : Number(values.confirm)
if (confirm !== null && !Number.isSafeInteger(confirm)) fail("--confirm takes the row total the listing printed")

const urlProblem = checkDatabaseUrl(process.env.DATABASE_URL, "scripts/delete-account.mjs")
if (urlProblem) fail(urlProblem)
const sql = neon(process.env.DATABASE_URL)

try {
  const rows = await listAccountRows(sql, accountId)
  for (const { table, n } of rows) console.log(`${table}: ${n}`)
  const total = rows.reduce((sum, row) => sum + row.n, 0)
  if (rows.find(row => row.table === "accounts").n === 0) fail(`\nno account ${accountId}; nothing deleted`)

  if (confirm === null) {
    console.log(`\n${total} row(s) would go. Nothing deleted; run again with --confirm ${total} to delete them.`)
    process.exit(0)
  }
  if (confirm !== total) fail(`\n--confirm ${confirm} does not match the ${total} row(s) listed; nothing deleted`)

  if (!(await deleteAccount(sql, accountId, confirm)))
    fail("\nthe rows changed while listing them; nothing deleted, list again")
  const after = (await listAccountRows(sql, accountId)).filter(row => row.n > 0)
  if (after.length) fail(`\nstill there: ${after.map(row => `${row.table} ${row.n}`).join(", ")}`)
  console.log(`\naccount ${accountId} deleted, ${total} row(s)`)
} catch (error) {
  fail(`failed: ${describe(error)}`)
}
