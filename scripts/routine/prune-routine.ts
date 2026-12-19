#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/prune-routine.ts [--dry-run]
 *
 * Moves what has outlived its use in routine/ to the Trash, in one /usr/bin/trash call. Retention is
 * KEEP_DAYS in scripts/lib/routine-prune.ts; what scripts still read stays (sponsors.json, offered.json,
 * selected.json, latest.md and the night it points to, the runs of episodes not in the list).
 * --dry-run lists the paths and changes nothing. new-episode.sh runs it on every run but a --probe, before the run's session starts.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

import { latestNightName, pruneList } from "../lib/routine-prune.ts"

const ROOT = "routine"
const dryRun = process.argv.includes("--dry-run")

const list = dir => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)) : [])
const folders = dir => list(dir).filter(name => statSync(join(ROOT, dir, name)).isDirectory())
const walk = path =>
  statSync(path).isDirectory() ? readdirSync(path).flatMap(name => walk(join(path, name))) : [statSync(path)]
const newestMs = path => Math.max(0, ...walk(path).map(stat => stat.mtimeMs))
const entriesOf = dir => readdirSync(dir).map(name => ({ name, newestMs: newestMs(join(dir, name)) }))
const bytes = path => walk(path).reduce((sum, stat) => sum + stat.size, 0)

const plan = () => {
  const tree = {
    runs: folders("runs").map(name => ({ name, entries: entriesOf(join(ROOT, "runs", name)) })),
    newEpisode: folders("new-episode").map(name => ({ name, entries: readdirSync(join(ROOT, "new-episode", name)) })),
    probes: list("probes"),
    captions: list("captions"),
  }
  const live = new Set(JSON.parse(readFileSync("public/podcast-folder/index.json", "utf-8")).map(e => e.slug))
  const latestPath = join(ROOT, "latest.md")
  const latestNight = existsSync(latestPath) ? latestNightName(readFileSync(latestPath, "utf-8")) : null
  const paths = pruneList(tree, { now: Date.now(), live, latestNight }).map(path => join(ROOT, path))
  return { paths, megabytes: (paths.reduce((sum, path) => sum + bytes(path), 0) / 1e6).toFixed(1) }
}

let paths, megabytes
try {
  ;({ paths, megabytes } = plan())
} catch (error) {
  console.error(`routine/: cleanup stopped: ${(error as Error).message}`)
  process.exit(1)
}

if (dryRun) {
  for (const path of paths) console.log(path)
  console.log(`would trash ${paths.length} paths, ${megabytes} MB`)
  process.exit(0)
}
if (paths.length === 0) {
  console.log("routine/: nothing to prune")
  process.exit(0)
}
const trashed = spawnSync("/usr/bin/trash", paths, { encoding: "utf-8" })
if (trashed.status !== 0) {
  console.error(`routine/: /usr/bin/trash failed (${trashed.status}): ${trashed.stderr.trim()}`)
  process.exit(1)
}
console.log(`routine/: trashed ${paths.length} paths, ${megabytes} MB`)
