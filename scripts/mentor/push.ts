#!/usr/bin/env node

/**
 * Push the mentor's recaps to the devices that turned notifications on.
 *
 *   node --env-file=.env.local scripts/mentor/push.ts [--user <sub>] [--today YYYY-MM-DD] [--dry-run] [--no-receipt]
 *   node --env-file=.env.local scripts/mentor/push.ts --user <sub> --note <mentor_notes id> [--dry-run] [--no-receipt]
 *
 * Without `--note` it is the path `daily.ts` takes each night: yesterday's day record and the weekly
 * summary written today, each only when it has content, is unseen and has no `pushed_at`; a note
 * pushed to at least one device gets `pushed_at`, so a rerun pushes nothing twice. Without `--user` it
 * runs for every account with a device that turned notifications on. `--note` pushes that one note as a test, whatever its
 * day, `seen_at` or `pushed_at`, and writes no `pushed_at`. `--dry-run` sends and writes nothing.
 * `--no-receipt` sends without `mutable`, so no device reports back and `last_sent_at` is not touched.
 */
import { neon } from "@neondatabase/serverless"

import { dayKey } from "../../shared/day.ts"
import { cliArgs } from "../lib/cli-args.ts"
import { checkDatabaseUrl } from "../lib/db-errors.ts"
import { describePush, pushRecaps, vapidFromEnv } from "../lib/push-send.ts"

const { values } = cliArgs(import.meta.url, {
  user: { type: "string" },
  today: { type: "string" },
  note: { type: "string" },
  "dry-run": { type: "boolean" },
  "no-receipt": { type: "boolean" },
})
const fail: (message: string) => never = message => {
  console.error(message)
  process.exit(1)
}

const dryRun = values["dry-run"] ?? false
const receipt = !values["no-receipt"]
const today = values.today ?? dayKey(new Date())
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) fail("--today must be YYYY-MM-DD")
const noteId = values.note ?? null
if (noteId === "") fail("--note <id> needs an id")
const onlyUser = values.user ?? null
if (onlyUser === "") fail("--user <sub> needs a sub")
if (noteId && !onlyUser) fail("--note needs --user")

const urlProblem = checkDatabaseUrl(process.env.DATABASE_URL, "scripts/mentor/push.ts")
if (urlProblem) fail(urlProblem)
const vapid = vapidFromEnv(process.env)
if (!vapid && !dryRun) fail("NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are required")
const sql = neon(process.env.DATABASE_URL!)

let failed = 0
const subscribed = async () =>
  (await sql.query("select distinct user_id from push_subscriptions")).map(row => String(row.user_id))
for (const userId of onlyUser ? [onlyUser] : await subscribed()) {
  try {
    const report = await pushRecaps({
      sql,
      vapid,
      userId,
      today,
      topics: ["day", "week"],
      noteId,
      receipt,
      dryRun,
    })
    if (report.failures.length) failed += 1
    console.log(`${userId}: ${describePush(report)}`)
  } catch (error) {
    failed += 1
    console.log(`${userId}: push failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
process.exit(failed ? 1 : 0)
