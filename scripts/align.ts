#!/usr/bin/env node

/**
 * Align an **already-ingested** episode to what the audio actually does: cut dead air off the edges,
 * then move caption switch points onto measured speech boundaries.
 *
 * Usage:
 *   node scripts/align.ts <slug> [--dry-run] [--check] [--no-trim] [--no-snap]
 *                                 [--tolerance 2.5] [--snap-range a-b]
 *
 * Why this exists: ad cut points sit in measured silence, or on whisper's cue boundaries where a seam
 * could not be measured — so a trimmed episode can open and close on silence. Inside a cue, vtt-to-sentences
 * interpolates by character offset, which misplaces a switch point whenever the cue also contains
 * non-speech. Both are measurement problems, and both are fixed here by measuring.
 *
 * Order matters: trimming shifts the whole caption timeline, so silence is re-detected on the
 * trimmed file before switch points are moved.
 *
 * Re-running is a no-op — see dead-air.ts for the margin/threshold coupling that guarantees it.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { mergeEdgeCuts } from "./lib/ad-cuts.ts"
import { TRANSCRIPT_FILE, parseTtml, servedWords } from "./lib/apple-transcript.ts"
import { readCsv, writeCsv } from "./lib/csv.ts"
import { planEdgeTrim, protectSpeech } from "./lib/dead-air.ts"
import { audioKeyFor, ensureBackup, uploadAudio } from "./lib/r2.ts"
import { type Span, detectSilence, mergeSilence } from "./lib/silence.ts"
import { type SnapMove, snapToSilence, switchPointDrift } from "./lib/snap-to-silence.ts"
import { ffprobeDuration, trimAudio } from "./lib/trim-audio.ts"
import { parseRange, secondsToTimestamp, timestampToSeconds } from "./lib/vtt-to-sentences.ts"

const OUT_ROOT = "public/podcast-folder"
/** A switch point further than this from any silence is worth listening to. See switchPointDrift. */
const DRIFT_REPORT_SECONDS = 1.5

const log = (...a) => console.log(...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

interface Options {
  slug: string | null
  dryRun: boolean
  check: boolean
  trim: boolean
  snap: boolean
  tolerance: number
  snapRange: Span | null
}

function parseArgs(argv: string[]) {
  const opts: Options = {
    slug: null,
    dryRun: false,
    check: false,
    trim: true,
    snap: true,
    tolerance: 2.5,
    snapRange: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--dry-run") opts.dryRun = true
    else if (a === "--check") opts.check = true
    else if (a === "--no-trim") opts.trim = false
    else if (a === "--no-snap") opts.snap = false
    else if (a === "--tolerance") opts.tolerance = Number.parseFloat(argv[++i])
    else if (a === "--snap-range") {
      const range = parseRange(argv[++i] ?? "")
      if (!range) die(`Invalid --snap-range: ${argv[i]} (format a-b, seconds or mm:ss)`)
      opts.snapRange = range
    } else if (!a.startsWith("--") && !opts.slug) opts.slug = a
    else die(`Unrecognized argument: ${a}`)
  }
  if (!opts.slug) die("Missing slug\nUsage: node scripts/align.ts <slug> [--dry-run] [--check] …")
  return opts as Options & { slug: string }
}

const opts = parseArgs(process.argv.slice(2))

const dir = join(OUT_ROOT, opts.slug)
const mp3Path = join(dir, "index.mp3")
const csvPath = join(dir, "index.csv")
const metaPath = join(dir, "index.json")
for (const p of [mp3Path, csvPath, metaPath]) if (!existsSync(p)) die(`Missing ${p}`)

const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
const duration = ffprobeDuration(mp3Path)
const sentences = readCsv(csvPath)

log(`▸ ${opts.slug}`)
log(`   ${sentences.length} lines, audio measured at ${duration.toFixed(2)}s`)

const silence = mergeSilence(detectSilence(mp3Path, { duration }))
const applePath = join(dir, TRANSCRIPT_FILE)
const speech = [
  ...sentences.map(s => [timestampToSeconds(s.startTime), timestampToSeconds(s.endTime)]),
  ...(existsSync(applePath)
    ? servedWords(parseTtml(readFileSync(applePath, "utf-8")), meta.adCuts ?? []).map(w => [w.start, w.end])
    : []),
]
const planned = opts.trim ? planEdgeTrim(duration, silence) : { headCut: 0, tailCut: duration }
const { headCut, tailCut, limited } = protectSpeech(planned, speech, duration)
if (limited.head) log(`   head trim held back to ${headCut.toFixed(2)}s: speech starts there`)
if (limited.tail) log(`   tail trim held back to ${tailCut.toFixed(2)}s: speech runs until then`)
if (opts.trim && !existsSync(applePath)) log(`   no ${TRANSCRIPT_FILE}: the trim is held back by the captions alone`)
const willTrim = headCut > 0.001 || tailCut < duration - 0.001

/* ── --check: report only, touch nothing ── */

if (opts.check) {
  const drift = switchPointDrift(sentences, silence)
  const over = drift.filter(d => d.distance > DRIFT_REPORT_SECONDS).sort((a, b) => b.distance - a.distance)
  const gaps: number[] = []
  for (let i = 0; i + 1 < sentences.length; i++) {
    const gap = timestampToSeconds(sentences[i + 1].startTime) - timestampToSeconds(sentences[i].endTime)
    if (gap > 0.001) gaps.push(gap)
  }
  log(`   head trim ${headCut > 0.001 ? `${headCut.toFixed(2)}s` : "none"}`)
  log(`   tail trim ${tailCut < duration - 0.001 ? `${(duration - tailCut).toFixed(2)}s` : "none"}`)
  log(
    `   switch points ${drift.length}; ${over.length} further than ${DRIFT_REPORT_SECONDS}s from any silence` +
      (over.length ? ` (worst ${over[0].distance.toFixed(1)}s @ ${over[0].at.toFixed(1)}s)` : ""),
  )
  log(`   gaps ${gaps.length}${gaps.length ? ` (max ${Math.max(...gaps).toFixed(2)}s)` : ""}`)
  log("   (report only — a large distance often just means continuous speech; listen before acting)")
  process.exit(0)
}

/* ── Part A: dead air ── */

let shifted = sentences
let nextDuration = duration
let nextMeta = meta

if (willTrim) {
  log(`▸ trimming dead air: keep ${headCut.toFixed(3)}s → ${tailCut.toFixed(3)}s`)

  nextDuration = tailCut - headCut

  /*
   * Both timelines move together. Only silence is being removed, so the words all survive — shift
   * by headCut and clamp to the new bounds. The last line does straddle the tail cut, and clamping
   * is exactly what it needs.
   */
  const clamp = t => Math.min(Math.max(t - headCut, 0), nextDuration)
  shifted = sentences
    .map(s => ({
      start: clamp(timestampToSeconds(s.startTime)),
      end: clamp(timestampToSeconds(s.endTime)),
      text: s.text,
    }))
    .filter(s => s.end - s.start > 0.001)
    .map(s => ({ startTime: secondsToTimestamp(s.start), endTime: secondsToTimestamp(s.end), text: s.text }))
  if (!shifted.length) die("No captions left after the edge trim — the plan must be wrong")

  const sourceDuration = meta.sourceDurationSeconds ?? Math.round(duration)
  nextMeta = {
    ...meta,
    durationSeconds: Math.round(nextDuration),
    sourceDurationSeconds: sourceDuration,
    adCuts: mergeEdgeCuts(meta.adCuts ?? [], {
      headCut,
      tailCut,
      trimmedDuration: duration,
      sourceDuration,
    }),
  }
  log(`   captions ${sentences.length} → ${shifted.length} lines`)
  log(`   adCuts → ${JSON.stringify(nextMeta.adCuts)}`)
} else {
  log("▸ no dead air at either edge")
}

/* ── Part B: switch points ── */

let moves: SnapMove[] = []
if (opts.snap) {
  /* Silence has to be re-measured on the trimmed audio, otherwise every candidate is off by headCut.
   * On a dry run there is no trimmed file yet, so shift the ranges we already have instead. */
  const nextSilence = willTrim
    ? mergeSilence(
        silence
          .map(([s, e]) => [s - headCut, Math.min(e - headCut, nextDuration)])
          .filter(([s, e]) => e > 0 && s < nextDuration)
          .map(([s, e]) => [Math.max(0, s), e]),
      )
    : silence

  const snapped = snapToSilence(shifted, nextSilence, { tolerance: opts.tolerance, range: opts.snapRange })
  shifted = snapped.sentences
  moves = snapped.moves

  log(`▸ switch points moved: ${moves.length}${opts.snapRange ? ` (within ${opts.snapRange.join("–")}s)` : ""}`)
  for (const m of moves)
    log(
      `   line ${m.index + 1}/${m.index + 2}  ${secondsToTimestamp(m.from)} → ${secondsToTimestamp(m.to)}` +
        `  (${m.to > m.from ? "+" : ""}${(m.to - m.from).toFixed(3)}s)  ${shifted[m.index].text.slice(0, 48)}`,
    )
}

if (opts.dryRun) {
  log("\n(--dry-run: nothing was written)")
  process.exit(0)
}

if (!willTrim && !moves.length) {
  log("\n✓ already aligned; nothing to write")
  process.exit(0)
}

/* ── Write ── */

let actual = duration
if (willTrim) {
  /*
   * index.mp3 is about to be overwritten in place, so a copy has to exist elsewhere first: R2 holding
   * these exact bytes at `audioURL`. If this run goes wrong: `git checkout` the
   * episode's files (which puts `audioURL` back), then node scripts/pull-audio.ts <slug> --force
   *
   * A new episode that was never uploaded or committed has no R2 copy yet; its copy is
   * index.untrimmed.mp3 beside it, and recovery is copying that back.
   */
  let backup
  try {
    backup = await ensureBackup(opts.slug, mp3Path)
  } catch (e) {
    die((e as Error).message)
  }
  log(
    backup.plan === "r2"
      ? `▸ backup confirmed in R2 (${backup.verifiedBy})`
      : `▸ never uploaded; backup kept at ${backup.path}`,
  )

  /*
   * The staging file lives in the episode directory, not tmpdir().
   *
   * renameSync across filesystems throws EXDEV, and /tmp is a separate mount on plenty of machines
   * (tmpfs on most Linux boxes). That used to be harmless — the rename was the first thing to touch
   * anything, so a failure changed nothing. Now that R2 is written just before it, a failed rename
   * would leave R2 holding trimmed audio that index.csv does not describe: silent caption drift in
   * production. Same directory means same filesystem means the rename is atomic and cannot fail that
   * way. The mp3 glob in .gitignore covers this name too, so a leftover cannot be committed either.
   */
  const tmpOut = join(dir, `.index.align.${process.pid}.mp3`)
  try {
    actual = trimAudio(mp3Path, tmpOut, [[headCut, tailCut]])
    /* Never trust the intended cut points: `-c copy` snaps to mp3 frame boundaries. */
    const drift = Math.abs(actual - nextDuration)
    log(`▸ trimmed; measured ${actual.toFixed(2)}s (expected ${nextDuration.toFixed(2)}s, drift ${drift.toFixed(3)}s)`)
    if (drift > 1) die(`Measured duration is off by ${drift.toFixed(2)}s (> 1s); treating the trim as failed`)

    /*
     * Upload before replacing the local file, so a failed upload leaves the run with nothing done.
     *
     * The ordering is the whole point. The trim changes the duration, so any state where index.csv
     * describes the new timeline and R2 still serves the old audio offsets every caption in
     * production — and nothing reports it: the page loads, the audio plays, the words are simply
     * wrong. Uploading from the temp file means a failure here has not touched index.mp3 and has not
     * written index.csv, so the abort is clean and re-running is the entire fix.
     */
    if (backup.plan === "r2") {
      try {
        const up = await uploadAudio(tmpOut, audioKeyFor(opts.slug, tmpOut))
        nextMeta = { ...nextMeta, audioURL: up.url }
        log(`▸ uploaded ${(up.bytes / 1e6).toFixed(1)}MB to ${up.url}  (etag ${up.etag.slice(0, 8)}…)`)
      } catch (e) {
        die(
          `R2 upload failed: ${(e as Error).message}\n  Nothing was changed — index.mp3 and index.csv are untouched. Re-run.`,
        )
      }
    }

    renameSync(tmpOut, mp3Path)
  } finally {
    rmSync(tmpOut, { force: true })
  }
  nextMeta = { ...nextMeta, durationSeconds: Math.round(actual) }
}

/* The last line may now claim to end past EOF; the shift used intended points, the file used frames. */
const lastEnd = timestampToSeconds(shifted.at(-1)!.endTime)
if (lastEnd > actual) shifted.at(-1)!.endTime = secondsToTimestamp(actual)

writeCsv(csvPath, shifted)
if (nextMeta !== meta) writeFileSync(metaPath, `${JSON.stringify(nextMeta, null, 2)}\n`)

if (willTrim) {
  const listPath = join(OUT_ROOT, "index.json")
  const list = JSON.parse(readFileSync(listPath, "utf-8"))
  const row = list.find(e => e.slug === opts.slug)
  if (row) {
    // Both, always. `duration` is a display string and `durationSeconds` is the number the home page
    // actually computes with — remaining time, the progress bar, "finished". Writing only the first
    // hides the drift: 1860s and 1858s both render "31m", so the row looks updated while the pill
    // reads three digits of stale length. episode-data.test.ts pins the two together.
    row.duration = `${Math.round(actual / 60)}m`
    row.durationSeconds = Math.round(actual)
    writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`)
    log(`   list duration=${row.duration} durationSeconds=${row.durationSeconds}`)
  }
}

log(`\n✓ ${dir}`)
if (willTrim) log(`  index.mp3    ${duration.toFixed(0)}s → ${actual.toFixed(0)}s`)
log(`  index.csv    ${shifted.length} lines  (${shifted[0].startTime} → ${shifted.at(-1)!.endTime})`)
if (nextMeta !== meta) log(`  index.json   durationSeconds=${nextMeta.durationSeconds}`)
