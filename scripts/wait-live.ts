#!/usr/bin/env node

/**
 * Usage:
 *   node --env-file-if-exists=.env.local scripts/wait-live.ts <slug>
 *
 * Waits until the site serves the pushed commit that holds this episode. The site names its commit in
 * the `x-vb-t` response header, which next.config.ts sets on Vercel.
 *
 * Exit: 0 live, or no NEXT_PUBLIC_SITE_ORIGIN to check · 1 cannot check · 2 not live within 15 minutes.
 */
import { spawnSync } from "node:child_process"

const POLL_MS = 10_000
const TIMEOUT_MS = 15 * 60_000

const slug = process.argv[2]
const fail = (code: number, msg: string): never => {
  console.error(`✗ ${msg}`)
  process.exit(code)
}
if (!slug || slug.startsWith("--")) fail(1, "Usage: node scripts/wait-live.ts <slug>")

const origin = process.env.NEXT_PUBLIC_SITE_ORIGIN?.replace(/\/+$/, "")
if (!origin) {
  console.log("no NEXT_PUBLIC_SITE_ORIGIN set: pushed, but whether it is live was not checked")
  process.exit(0)
}

const run = (...args: string[]) => spawnSync("git", args, { encoding: "utf-8" })
const git = (...args: string[]) => {
  const r = run(...args)
  if (r.error || r.status !== 0) fail(1, `git ${args.join(" ")}\n${(r.stderr || r.error?.message || "").trim()}`)
  return r.stdout.trim()
}

git("fetch", "--quiet", "origin", "main")
const commit = git("log", "-1", "--format=%H", "origin/main", "--", `public/podcast-folder/${slug}/`)
if (!commit) fail(1, `origin/main has no public/podcast-folder/${slug}/`)

const servedCommit = async () => {
  const res = await fetch(`${origin}/?t=${Date.now()}`, {
    method: "HEAD",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  return res?.headers.get("x-vb-t") ?? null
}

const startedAt = Date.now()
let served: string | null = null
for (;;) {
  served = await servedCommit()
  if (served && run("merge-base", "--is-ancestor", commit, served).status === 0) {
    console.log(`live: ${slug} (the site serves ${served})`)
    process.exit(0)
  }
  if (Date.now() - startedAt >= TIMEOUT_MS) break
  await new Promise(resolve => setTimeout(resolve, POLL_MS))
}
fail(
  2,
  `not live after 15 minutes: ${slug} (the site serves ${served ?? "no commit it names"}); see the deployment on Vercel`,
)
