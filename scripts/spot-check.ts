#!/usr/bin/env node

/**
 * Print the caption lines of an episode that are worth checking by hand.
 *
 * Usage:
 *   node scripts/spot-check.ts <slug> [--max 20] [--no-silence] [--json]
 *
 * Three things about an ingested episode no test can settle: whether the English matches the audio,
 * whether the Chinese is right, and whether the sentences were split in sensible places. Someone has
 * to listen and read. This does not do that — it decides *where to look*, so the job is twenty lines
 * with timestamps instead of half an hour of audio.
 *
 * **It never says an episode is correct.** A clean list means no rule fired, which is not the same
 * thing, and nothing here should be quoted as though it were.
 *
 * The rules and their measured hit rates live in `lib/spot-check.ts`, which is pure. This file only
 * loads files, optionally measures silence with ffmpeg, and formats.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { shiftSeconds } from "./lib/ad-cuts.ts"
import { readCsv } from "./lib/csv.ts"
import { detectSilence, mergeSilence } from "./lib/silence.ts"
import { type SwitchPointDrift, switchPointDrift } from "./lib/snap-to-silence.ts"
import { DEFAULTS, pickSpotChecks } from "./lib/spot-check.ts"
import { timestampToSeconds } from "./lib/vtt-to-sentences.ts"

const OUT_ROOT = "public/podcast-folder"
/** Matches align.ts: a switch point further than this from any silence is worth listening to. */
const DRIFT_REPORT_SECONDS = 1.5

const log = (...a: unknown[]) => console.log(...a)
const warn = (...a: unknown[]) => console.warn("⚠ ", ...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

const clock = (t: number) => {
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

function parseArgs(argv: string[]) {
  const opts: { slug: string | null; max: number; silence: boolean; json: boolean } = {
    slug: null,
    max: DEFAULTS.maxPicks,
    silence: true,
    json: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--no-silence") opts.silence = false
    else if (a === "--json") opts.json = true
    else if (a === "--max") opts.max = Number.parseInt(argv[++i], 10)
    else if (!a.startsWith("--") && !opts.slug) opts.slug = a
    else die(`Unrecognized argument: ${a}`)
  }
  if (!opts.slug) die("Missing slug\nUsage: node scripts/spot-check.ts <slug> [--max 20] [--no-silence] [--json]")
  if (!Number.isFinite(opts.max) || opts.max < 1) die("--max must be a positive integer")
  return opts as typeof opts & { slug: string }
}

const opts = parseArgs(process.argv.slice(2))

const dir = join(OUT_ROOT, opts.slug)
const csvPath = join(dir, "index.csv")
const metaPath = join(dir, "index.json")
for (const p of [csvPath, metaPath]) if (!existsSync(p)) die(`Missing ${p}`)

const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
const rows = readCsv(csvPath)
const sentences = rows.map(r => ({
  start: timestampToSeconds(r.startTime),
  end: timestampToSeconds(r.endTime),
  text: r.text,
}))

const zhPath = join(dir, TRANSLATION_FILE)
let translations: Record<string, string> = {}
if (existsSync(zhPath)) {
  const parsed = JSON.parse(readFileSync(zhPath, "utf-8"))
  translations = parsed.translations ?? parsed
}

/*
 * Ad seams on the *served* timeline. adCuts are delivered-timeline ranges, so each cut's end maps
 * through shiftSeconds to the single instant where the two kept sides were joined.
 */
const seams = (meta.adCuts ?? [])
  .map(([, end]) => shiftSeconds(end, meta.adCuts))
  .filter(t => typeof t === "number" && t > 0.001 && t < sentences.at(-1)!.end)

/*
 * Silence drift needs the audio, which is gitignored and may simply not be here. Missing audio is a
 * reason to say so and carry on with the text rules, not to fail — the other seven rules do not need it.
 */
let drift: SwitchPointDrift[] = []
const mp3Path = join(dir, "index.mp3")
if (opts.silence) {
  if (!existsSync(mp3Path)) {
    warn(`No ${mp3Path}, so switch points cannot be measured against silence.`)
    warn(`  Fetch it with: node scripts/pull-audio.ts ${opts.slug}`)
  } else {
    try {
      const silence = mergeSilence(detectSilence(mp3Path, { duration: meta.durationSeconds }))
      /* switchPointDrift reads `endTime` as a timestamp string, so it takes the raw CSV rows —
       * not the seconds-converted shape pickSpotChecks wants. */
      drift = switchPointDrift(rows, silence).filter(d => d.distance > DRIFT_REPORT_SECONDS)
    } catch (e) {
      warn(`Silence detection failed (${(e as Error).message}); continuing without it.`)
    }
  }
}

const { picks, omitted, flagged } = pickSpotChecks({ sentences, translations, seams, drift }, { maxPicks: opts.max })

if (opts.json) {
  log(JSON.stringify({ slug: opts.slug, flagged, omitted, picks }, null, 2))
  process.exit(0)
}

/* Counted per sentence, not per key: index.zh.json is keyed by text, so repeated lines share one
 * entry and a key count reads as missing translations that are not missing. */
const translated = sentences.filter(s => typeof translations[s.text] === "string" && translations[s.text].length).length

log(`▸ ${opts.slug}`)
log(`   ${sentences.length} lines, ${translated} translated, ${seams.length} ad seam(s)`)
log(`   ${flagged} line(s) flagged; showing ${picks.length}`)
if (!drift.length && opts.silence && existsSync(mp3Path)) log("   no switch point is more than 1.5s from a silence")

if (!picks.length) {
  log("\n   Nothing tripped a rule.")
} else {
  log("")
  for (const p of picks) {
    log(`  ${clock(p.start)}  line ${p.index + 1}  [${p.reasons.join(" ")}]`)
    log(`     ${p.text}`)
    if (p.zh) log(`     ${p.zh}`)
    log("")
  }
}

/* Never a silent cap: a run that hid 34 duplicate translations must not read as a clean one. */
const held = Object.entries(omitted)
if (held.length) {
  log(`   not shown — the list is capped at ${opts.max}, and at ${DEFAULTS.maxPerReason} per reason:`)
  for (const [reason, n] of held.sort((a, b) => b[1] - a[1])) log(`     ${n} more  ${reason}`)
  log(`   Raise it with --max if you want them: node scripts/spot-check.ts ${opts.slug} --max ${flagged}`)
  log("")
}

log("   Open the episode and check these against the audio.")
log("   A clean list means no rule fired — it is not a statement that the captions are correct.")
