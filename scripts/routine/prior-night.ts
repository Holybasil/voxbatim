#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/prior-night.ts --today <YYYY-MM-DD> [--dry-run]
 *
 * Run by new-episode.sh before a night starts. Looks at every evening session still running
 * (tmux voxbatim-new-episode-<day>-<HHMM>, the name of its night folder) and at last night's folders, closes the
 * sessions that offered candidates nobody picked (--dry-run only names them), and prints one sentence for the
 * phone, or nothing.
 *
 * Exit: 0 tonight goes on (the sentence, if any, goes into the candidates notification)
 * · 3 tonight does not start; the sentence is the one notification to send · 1 this script's own failure.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { cliArgs } from "../lib/cli-args.ts"
import { addDayKey } from "../lib/mentor-candidates.ts"
import { noPushAccess } from "../lib/night-push.ts"
import { type Night, priorNight } from "../lib/prior-night.ts"

const { values } = cliArgs(
  import.meta.url,
  { today: { type: "string" }, "dry-run": { type: "boolean" } },
  { badArgsExit: 1 },
)
const today = values.today ?? ""
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
  console.error("✗ Usage: node scripts/routine/prior-night.ts --today <YYYY-MM-DD> [--dry-run]")
  process.exit(1)
}

const NIGHTS = "routine/new-episode"
const RUNS = "routine/runs"
const readJson = (p: string) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf-8")) : null)
const run = (cmd: string, ...a: string[]) => spawnSync(cmd, a, { encoding: "utf-8" })
const FETCH_TIMEOUT_MS = 30_000
const folders = existsSync(NIGHTS) ? readdirSync(NIGHTS).sort() : []

const socketDir = join(process.env.TMUX_TMPDIR || "/tmp", `tmux-${process.getuid!()}`)
const live = (existsSync(socketDir) ? readdirSync(socketDir) : []).flatMap(name => {
  const m = name.match(/^voxbatim-new-episode-(\d{4}-\d{2}-\d{2}(?:-\d{4})?)$/)
  if (!m || run("tmux", "-L", name, "has-session").status !== 0) return []
  const own = m[1].length > 10 ? folders.find(f => f === m[1]) : folders.filter(f => f.startsWith(m[1])).at(-1)
  return [{ name, folder: own ? join(NIGHTS, own) : null }]
})

const states = (existsSync(RUNS) ? readdirSync(RUNS) : [])
  .map(s => readJson(join(RUNS, s, "state.json")))
  .filter(Boolean)
const liveFolders = new Set(live.map(l => l.folder))
const nights: Night[] = folders
  .filter(f => f.startsWith(addDayKey(today, -1)) || liveFolders.has(join(NIGHTS, f)))
  .map(f => {
    const folder = join(NIGHTS, f)
    const summary = readJson(join(folder, "summary.json"))
    const state =
      states.find(s => s.nightDir?.replace(/\/$/, "") === folder) ??
      (summary?.slug ? readJson(join(RUNS, summary.slug, "state.json")) : null)
    return {
      day: f.slice(0, 10),
      folder,
      offered: existsSync(join(folder, "offered.json")),
      selected: readJson(join(folder, "selected.json")),
      slug: summary?.slug ?? state?.slug ?? null,
      held: state?.data?.held ?? null,
      parked: state?.data?.parked ?? null,
      commit: state?.data?.commit ?? null,
      summary,
    }
  })

const quietGit = (...a: string[]) =>
  spawnSync("git", a, {
    encoding: "utf-8",
    timeout: FETCH_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  })
const canPush = (() => {
  if (run("git", "remote", "get-url", "origin").status !== 0) return false
  const access = quietGit("push", "--dry-run", "--no-verify", "origin", "HEAD:main")
  return !(access.status !== 0 && noPushAccess(access.stderr ?? ""))
})()
const published = canPush ? "origin/main" : "main"
if (canPush) {
  const fetched = quietGit("fetch", "--quiet", "origin", "main")
  if (fetched.status !== 0)
    console.error(
      `! git fetch failed; using the last origin/main fetched: ${(fetched.stderr || fetched.error?.message || "").trim()}`,
    )
}
const branches = run("git", "for-each-ref", "--format=%(refname:short)", "refs/heads/hold", "refs/heads/parked")
  .stdout.split("\n")
  .filter(Boolean)
const slugs = new Set([...nights.map(n => n.slug), ...branches.map(b => b.slice(b.indexOf("/") + 1))].filter(Boolean))
const onMain = new Set(
  [...slugs].filter(s =>
    run("git", "log", "-1", "--format=%H", published, "--", `public/podcast-folder/${s}/`).stdout.trim(),
  ),
)

const r = priorNight({ today, live, nights, onMain: onMain as Set<string>, branches })
for (const name of r.close) {
  if (values["dry-run"]) console.error(`would close ${name} (nobody picked an episode)`)
  else {
    const killed = run("tmux", "-L", name, "kill-server")
    console.error(
      killed.status === 0
        ? `closed ${name}: nobody picked an episode`
        : `! could not close ${name}: ${killed.stderr.trim()}`,
    )
  }
}
if (r.notice) console.log(r.notice)
process.exit(r.action === "block" ? 3 : 0)
