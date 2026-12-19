#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/push-night.ts <slug> [--dry-run]
 *
 * Checks and pushes the night's episode. `wait-live.ts <slug>` then says when the site has it.
 *
 * Exit: 0 pushed, or would be · 1 failed · 2 refused, with the reasons · 3 there is no `origin` this
 * checkout may push to, so the episode stays on main and nothing is wrong.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { noPushAccess, pushRefusals } from "../lib/night-push.ts"

const args = process.argv.slice(2)
const slug = args.find(a => !a.startsWith("--"))
const dryRun = args.includes("--dry-run")
const fail: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}
if (!slug) fail("Usage: node scripts/routine/push-night.ts <slug> [--dry-run]")

const git = (...a) => {
  const r = spawnSync("git", a, { encoding: "utf-8" })
  if (r.error || r.status !== 0) fail(`git ${a.join(" ")}\n${(r.stderr || r.stdout || r.error?.message || "").trim()}`)
  return r.stdout.trim()
}

const statePath = join("routine/runs", slug, "state.json")
if (!existsSync(statePath)) fail(`No run for ${slug} at ${statePath}`)
const { commit: recorded, held } = JSON.parse(readFileSync(statePath, "utf-8")).data ?? {}

const stays = why => {
  console.log(`not pushed, and the episode stays on main: ${why}`)
  process.exit(3)
}
if (spawnSync("git", ["remote", "get-url", "origin"]).status !== 0) stays("this checkout has no origin")
const access = spawnSync("git", ["push", "--dry-run", "--no-verify", "origin", "HEAD:main"], {
  encoding: "utf-8",
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
})
if (access.status !== 0 && noPushAccess(access.stderr)) stays("you cannot push to this checkout's origin")

git("fetch", "--quiet", "origin", "main")
const ahead = git("log", "--format=%H%x09%h%x09%s", "origin/main..HEAD")
  .split("\n")
  .filter(Boolean)
  .map(line => {
    const [hash, short, ...subject] = line.split("\t")
    return { hash, short, subject: subject.join("\t") }
  })

const refusals = pushRefusals({
  slug,
  branch: git("rev-parse", "--abbrev-ref", "HEAD"),
  commit: recorded ? git("rev-parse", "--verify", `${recorded}^{commit}`) : null,
  ahead,
  behind: Number(git("rev-list", "--count", "HEAD..origin/main")),
  held,
})

if (refusals.length) {
  console.log(`not pushed:\n${refusals.map(r => `- ${r}`).join("\n")}`)
  process.exit(2)
}

const listed = ahead.map(c => `${c.short} ${c.subject}`).join("; ")
if (dryRun) {
  console.log(`would push: ${listed} (--dry-run, nothing pushed)`)
  process.exit(0)
}

const push = spawnSync("git", ["push", "origin", "main"], { encoding: "utf-8" })
if (push.error || push.status !== 0) fail(`git push failed: ${(push.stderr || push.error?.message || "").trim()}`)
console.log(
  `pushed: ${listed} → origin/main. Not live yet: run node --env-file-if-exists=.env.local scripts/wait-live.ts ${slug} next`,
)
