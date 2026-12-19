#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/night-usage.ts <session-id> [--slug <slug>]
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { askWaits, episodeTime, sumUsage, weighted } from "../lib/night-usage.ts"

const args = process.argv.slice(2)
const sid = args.find(a => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--slug")
const slug = args.includes("--slug") ? args[args.indexOf("--slug") + 1] : null
if (!sid) {
  console.error("Usage: node scripts/routine/night-usage.ts <session-id> [--slug <slug>]")
  process.exit(1)
}

const projects = join(process.env.HOME!, ".claude/projects")
const readEntries = path =>
  readFileSync(path, "utf-8")
    .split("\n")
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })

const mainPath = join(projects, process.cwd().replaceAll("/", "-"), `${sid}.jsonl`)
if (!existsSync(mainPath)) {
  console.error(`No transcript at ${mainPath}`)
  process.exit(1)
}
const entries = readEntries(mainPath)
const stamps = entries.map(e => Date.parse(e.timestamp)).filter(Number.isFinite)
const from = Math.min(...stamps)
const to = Math.max(...stamps)

const main = sumUsage(entries)
const waits = askWaits(entries)

const sub: {
  calls: number
  turns: number
  input: number
  read: number
  write1h: number
  write5m: number
  output: number
  weighted?: number
} = { calls: 0, turns: 0, input: 0, read: 0, write1h: 0, write5m: 0, output: 0 }
for (const dir of readdirSync(projects).filter(d => d.includes("claude-cli-"))) {
  for (const file of readdirSync(join(projects, dir)).filter(f => f.endsWith(".jsonl"))) {
    const call = readEntries(join(projects, dir, file))
    const first = Date.parse(call.find(e => e.timestamp)?.timestamp)
    if (!(first >= from && first <= to)) continue
    const u = sumUsage(call)
    sub.calls++
    for (const k of ["turns", "input", "read", "write1h", "write5m", "output"]) sub[k] += u[k]
  }
}
sub.weighted = weighted(sub)

const durationSeconds = slug
  ? JSON.parse(readFileSync(join("public/podcast-folder", slug, "index.json"), "utf-8")).durationSeconds
  : null
const minutes = durationSeconds ? durationSeconds / 60 : null
const k = n => `${(n / 1000).toFixed(1)}K`
const min = s => (s == null ? "—" : `${(s / 60).toFixed(1)} min`)
const waited = waits.reduce((s, w) => s + w.seconds, 0)
const total = main.weighted + sub.weighted

const report = {
  sessionId: sid,
  main: { turns: main.turns, weighted: Math.round(main.weighted), firstContext: null },
  subCalls: { calls: sub.calls, weighted: Math.round(sub.weighted) },
  weightedTotal: Math.round(total),
  perAudioMinute: minutes ? Math.round(total / minutes) : null,
  wallSeconds: (to - from) / 1000,
  questions: waits.length,
  waitedSeconds: waited,
  episodeSeconds: episodeTime(waits),
}
const firstTurn = entries.find(e => e.type === "assistant" && e.message?.usage)?.message.usage
if (firstTurn)
  report.main.firstContext =
    (firstTurn.input_tokens ?? 0) +
    (firstTurn.cache_read_input_tokens ?? 0) +
    (firstTurn.cache_creation_input_tokens ?? 0)

console.log(
  `main session   ${main.turns} turns, weighted ${k(main.weighted)}, first context ${k(report.main.firstContext ?? 0)}`,
)
console.log(`claude -p      ${sub.calls} calls, weighted ${k(sub.weighted)}`)
console.log(`total          weighted ${k(total)}${minutes ? `, ${k(total / minutes)} per audio minute` : ""}`)
console.log(
  `time           ${min(report.wallSeconds)} first to last turn; ${waits.length} questions, ${min(waited)} waiting`,
)
console.log(
  `episode        ${min(report.episodeSeconds)} from the first answer to the last question, waits in between removed`,
)
console.log(JSON.stringify(report))
