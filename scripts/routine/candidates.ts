import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"

import { libraryIndex, pickCandidates, staleOffers } from "../lib/episode-candidates.ts"
import { getJson } from "../lib/feed.ts"

const USAGE =
  "usage: node scripts/routine/candidates.ts [--days 60] [--per-show 3] [--json] [--full <trackId>[,<trackId>…]]"
const args = process.argv.slice(2)
let days = 60
let perShow = 3
let json = false
let full: Set<string> | null = null

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--days") days = Number(args[++i])
  else if (args[i] === "--per-show") perShow = Number(args[++i])
  else if (args[i] === "--json") json = true
  else if (args[i] === "--full" && args[i + 1]) full = new Set(args[++i].split(","))
  else {
    console.error(USAGE)
    process.exit(1)
  }
}

if (!Number.isFinite(days) || !Number.isFinite(perShow)) {
  console.error(USAGE)
  process.exit(1)
}

const shows = JSON.parse(readFileSync(".claude/routine/shows.json", "utf-8"))
const DECLINED = ".claude/routine/declined.json"
const NIGHTS = "routine/new-episode"
const readJson = path => (existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null)
const nights = (existsSync(NIGHTS) ? readdirSync(NIGHTS) : [])
  .map(night => ({
    offered: readJson(`${NIGHTS}/${night}/offered.json`) ?? [],
    selected: readJson(`${NIGHTS}/${night}/selected.json`)?.url?.match(/[?&]i=(\d+)/)?.[1] ?? null,
  }))
  .filter(night => night.offered.length)
const stale = staleOffers(nights)
const declined = new Set([...(readJson(DECLINED) ?? []).map(d => String(d.trackId)), ...stale])
const LIST = "public/podcast-folder/index.json"
const git = (...a) => spawnSync("git", a, { encoding: "utf-8" })
const held = git("for-each-ref", "--format=%(refname)", "refs/heads/hold/", "refs/heads/parked/")
  .stdout.split("\n")
  .filter(Boolean)
  .flatMap(ref => {
    const shown = git("show", `${ref}:${LIST}`)
    return shown.status === 0 ? JSON.parse(shown.stdout) : []
  })
const library = libraryIndex([...JSON.parse(readFileSync(LIST, "utf-8")), ...held])

const lookups = await Promise.allSettled(
  shows.map(show => getJson(`https://itunes.apple.com/lookup?id=${show.id}&entity=podcastEpisode&limit=30`)),
)

const failed: string[] = []
const episodes: unknown[] = []
lookups.forEach((lookup, i) => {
  if (lookup.status === "fulfilled") episodes.push(...(lookup.value.results ?? []))
  else failed.push(`${shows[i].name}: ${lookup.reason?.message ?? lookup.reason}`)
})

const candidates = pickCandidates(episodes, { library, shows, declined, now: Date.now(), days })
const perShowCount = new Map()
const shown = candidates.filter(c => {
  const n = perShowCount.get(c.showId) ?? 0
  perShowCount.set(c.showId, n + 1)
  return n < perShow
})

const latestShow = shows.find(show => String(show.id) === library.latestShowId)?.name ?? library.latestShowId

if (full) {
  const picked = candidates.filter(c => full.has(c.trackId))
  for (const c of picked) {
    console.log(`\n${c.core ? "★ " : ""}${c.show} | ${c.released.slice(0, 10)} | ${c.minutes}m | ${c.title}`)
    console.log(`  ${c.url}`)
    console.log(`  ${c.description}`)
  }
  const missing = [...full].filter(id => !picked.some(c => c.trackId === id))
  for (const id of missing) console.log(`\n! not among the candidates — ${id}`)
  const night = process.env.VOXBATIM_NIGHT_DIR
  if (night && existsSync(night)) {
    const offeredPath = `${night.replace(/\/$/, "")}/offered.json`
    const offered = new Set([...(readJson(offeredPath) ?? []), ...picked.map(c => c.trackId)])
    writeFileSync(offeredPath, `${JSON.stringify([...offered])}\n`)
  }
} else if (json) {
  console.log(JSON.stringify({ latestShow, failed, candidates: shown }, null, 2))
} else {
  console.log(
    `${shown.length} candidate(s) from ${shows.length} shows · last ${days} days · skipped ${latestShow} · ${stale.size} dropped after 3 unpicked nights`,
  )
  for (const c of shown) {
    console.log(`\n${c.core ? "★ " : ""}${c.show} | ${c.released.slice(0, 10)} | ${c.minutes}m | ${c.title}`)
    console.log(`  ${c.url}`)
    console.log(`  ${c.description.slice(0, 200)}${c.description.length > 200 ? "…" : ""}`)
  }
  for (const f of failed) console.log(`\n! lookup failed — ${f}`)
}
