#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/publish-night.ts <slug>
 *
 * Puts the night's committed episode live: push-night.ts --dry-run, push-night.ts, then wait-live.ts; a push
 * refused or failed holds the episode with hold-night.ts instead. Prints each script's output as it was, then one
 * last line `Live: …` for the report.
 *
 * Exit: 0 live · 2 not pushed (held, already held, or could not be held) · 3 there is no `origin` this checkout
 * may push to, so the episode stays on main and nothing is wrong · 4 pushed but not confirmed live (wait-live.ts
 * failed, timed out, or had no NEXT_PUBLIC_SITE_ORIGIN to check) · 1 this script's own failure.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { publishOutcome } from "../lib/night-push.ts"

const slug = process.argv[2]
if (!slug || slug.startsWith("--")) {
  console.error("✗ Usage: node scripts/routine/publish-night.ts <slug>")
  process.exit(1)
}
const statePath = join("routine/runs", slug, "state.json")
if (!existsSync(statePath)) {
  console.error(`✗ No run for ${slug} at ${statePath}`)
  process.exit(1)
}
const held: string | null = JSON.parse(readFileSync(statePath, "utf-8")).data?.held ?? null

const step = (...args: string[]) => {
  console.log(`$ node ${args.join(" ")}`)
  const r = spawnSync("node", args, { encoding: "utf-8" })
  const out = [r.stdout, r.stderr, r.error?.message]
    .map(s => s?.trim())
    .filter(Boolean)
    .join("\n")
  if (out) console.log(out)
  return { code: r.status ?? 1, out }
}

const dryRun = step("scripts/routine/push-night.ts", slug, "--dry-run")
const push = dryRun.code === 0 ? step("scripts/routine/push-night.ts", slug) : dryRun
const hold = push.code !== 0 && push.code !== 3 && !held ? step("scripts/routine/hold-night.ts", slug) : null
const live = push.code === 0 ? step("--env-file-if-exists=.env.local", "scripts/wait-live.ts", slug) : null

const { code, line } = publishOutcome({ slug, held, push, hold, live })
console.log(line)
process.exit(code)
