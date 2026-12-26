#!/usr/bin/env node

/**
 * Re-trim DAI ads from an **already-ingested** episode: cut the audio, shift the captions, update metadata.
 *
 * Usage:
 *   node scripts/retrim.ts <slug> [--dry-run] [--force] [--cut a-b]… [--tolerance 3]
 *   node scripts/retrim.ts <slug> --trimmed-cut a-b… [--dry-run] [--no-upload]
 *   node scripts/retrim.ts <slug> --sponsors <sponsors.json> [--dry-run] [--no-upload]
 *
 * - Backfilling cannot work by re-running ingest: DAI delivers different bytes every time, so a
 *   fresh download has **different ad positions** and ranges computed against the existing
 *   index.mp3 do not apply. adCuts means "bound to this specific file on disk", so backfilling
 *   must operate on the local files in place.
 * - Automatic location uses the publisher <podcast:transcript> (the ad-free master) as a text
 *   reference; when the feed has none, pass ranges manually with --cut.
 * - --trimmed-cut removes more from an episode that is already trimmed, with ranges on its current
 *   (trimmed) timeline. It works from index.csv and index.words.json, never index.source.vtt, so
 *   corrected captions survive; the ranges are folded into adCuts on the delivered timeline.
 * - --sponsors applies the cuts sponsors.ts decided on, as --trimmed-cut does, and removes the
 *   caption lines between the sentence before each read and the sentence after it, whole, with
 *   their translations and word times.
 * - --no-upload leaves R2 alone; follow with `push-audio.ts <slug> --force` before committing.
 * - The trimmed audio goes to a new key named after its bytes and `audioURL` moves to it with the
 *   captions, so pages opened before the deploy keep the old audio their captions describe. --sponsors
 *   on an episode already in R2 also keeps index.untrimmed.mp3, the copy left once the old key is
 *   deleted; restoring an episode is in pipeline.md.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { md5Of } from "./lib/ad-check.ts"
import {
  type CutJoin,
  adFlagsFromCuts,
  checkSeams,
  clampCuts,
  cutSentences,
  cutTrimmed,
  keepRanges,
  seamReport,
  totalCutSeconds,
  usableMaster,
} from "./lib/ad-cuts.ts"
import { planAdCuts } from "./lib/ad-seams.ts"
import { readCsv, writeCsv } from "./lib/csv.ts"
import { getText, resolveEpisode } from "./lib/feed.ts"
import { audioKeyFor, ensureBackup, uploadAudio } from "./lib/r2.ts"
import type { Span } from "./lib/silence.ts"
import type { PlannedSponsorCut } from "./lib/sponsor-segments.ts"
import { ffprobeDuration, trimAudio } from "./lib/trim-audio.ts"
import { parseRange, parseVtt, timestampToSeconds } from "./lib/vtt-to-sentences.ts"

const OUT_ROOT = "public/podcast-folder"

const log = (...a) => console.log(...a)
const warn = (...a) => console.warn("⚠ ", ...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

let uploadedURL: string | null = null

const fmt = t => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(3).padStart(6, "0")}`

interface Options {
  slug: string | null
  dryRun: boolean
  force: boolean
  upload: boolean
  cuts: Span[]
  trimmedCuts: Span[]
  joins: CutJoin[]
  sponsorsAudio: string | null
  keepUntrimmed: boolean
  tolerance: number
}

function parseArgs(argv: string[]) {
  const opts: Options = {
    slug: null,
    dryRun: false,
    force: false,
    upload: true,
    cuts: [],
    trimmedCuts: [],
    joins: [],
    sponsorsAudio: null,
    keepUntrimmed: false,
    tolerance: 3,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--dry-run") opts.dryRun = true
    else if (a === "--force") opts.force = true
    else if (a === "--no-upload") opts.upload = false
    else if (a === "--trimmed-cut") {
      const range = parseRange(argv[++i] ?? "")
      if (!range) die(`Invalid --trimmed-cut range: ${argv[i]} (format a-b, seconds or mm:ss)`)
      opts.trimmedCuts.push(range)
    } else if (a === "--sponsors") {
      const path = argv[++i]
      if (!path || !existsSync(path)) die(`--sponsors needs an existing sponsors.json, got ${path}`)
      const file = JSON.parse(readFileSync(path, "utf-8")) as {
        segments: PlannedSponsorCut[]
        audio?: { md5: string }
      }
      const planned = file.segments.filter(s => s.cut)
      if (!planned.length) die(`${path} has no segment to cut`)
      opts.sponsorsAudio = file.audio?.md5 ?? null
      opts.trimmedCuts.push(...planned.map(s => s.cut!))
      opts.keepUntrimmed = true
      opts.joins.push(...planned.map(s => s.join!))
    } else if (a === "--tolerance") opts.tolerance = Number.parseFloat(argv[++i])
    else if (a === "--cut") {
      const range = parseRange(argv[++i] ?? "")
      if (!range) die(`Invalid --cut range: ${argv[i]} (format a-b, seconds or mm:ss)`)
      opts.cuts.push(range)
    } else if (!a.startsWith("--") && !opts.slug) opts.slug = a
    else die(`Unrecognized argument: ${a}`)
  }
  if (!opts.slug) die("Missing slug\nUsage: node scripts/retrim.ts <slug> [--dry-run] [--force] [--cut a-b]…")
  if (opts.trimmedCuts.length && (opts.cuts.length || opts.force))
    die("--trimmed-cut and --sponsors work on the trimmed timeline and cannot be combined with --cut or --force")
  return opts as Options & { slug: string }
}

const opts = parseArgs(process.argv.slice(2))

const dir = join(OUT_ROOT, opts.slug)
const mp3Path = join(dir, "index.mp3")
const vttPath = join(dir, "index.source.vtt")
const metaPath = join(dir, "index.json")
for (const p of [mp3Path, vttPath, metaPath]) if (!existsSync(p)) die(`Missing ${p}`)

const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
if (opts.sponsorsAudio && md5Of(mp3Path) !== opts.sponsorsAudio)
  die("index.mp3 is not the audio the --sponsors file was planned on; plan it again")
if (opts.trimmedCuts.length) {
  await cutTrimmedEpisode()
  process.exit(0)
}
if (meta.adCuts && !opts.force) {
  die(
    `${opts.slug} has already been trimmed (adCuts present). Trimming again would cut a second time on an already-trimmed timeline — pass --force if that is really intended.`,
  )
}

const whisperVtt = readFileSync(vttPath, "utf-8")
const delivered = ffprobeDuration(mp3Path)
log(`▸ ${opts.slug}`)
log(`   delivered audio measured at ${delivered.toFixed(2)}s`)

/* ── Derive ad ranges ── */

let cuts
let isAd
let feedDeclared: number | null = null
let masterVtt: string | null = null
const cues = parseVtt(whisperVtt)

if (opts.cuts.length) {
  cuts = clampCuts(
    [...opts.cuts].sort((a, b) => a[0] - b[0]),
    delivered,
  )
  isAd = adFlagsFromCuts(cues, cuts)
  log(`▸ Using ${cuts.length} manual --cut range(s); automatic derivation and self-check skipped`)
  const unchecked = "the kept and dropped lines are not cross-checked against the publisher transcript"
  try {
    const { info } = await resolveEpisode(meta.url)
    if (info.transcript?.url) {
      masterVtt = usableMaster(await getText(info.transcript.url))
      if (!masterVtt) warn(`The publisher transcript (${info.transcript.type}) holds no captions, so ${unchecked}`)
    } else log(`   the feed has no <podcast:transcript>, so ${unchecked}`)
  } catch (e) {
    warn(`Could not fetch the publisher transcript (${(e as Error).message}), so ${unchecked}`)
  }
} else {
  log("▸ Resolving feed, fetching the publisher <podcast:transcript> as alignment reference …")
  let resolved
  try {
    resolved = await resolveEpisode(meta.url)
  } catch (e) {
    die(`Feed resolution failed: ${(e as Error).message}\nYou can pass ranges manually with --cut instead.`)
  }
  feedDeclared = resolved.ep?.trackTimeMillis ? resolved.ep.trackTimeMillis / 1000 : null

  if (!resolved.info.transcript?.url) {
    die(
      "The feed has no <podcast:transcript>, so there is no alignment reference.\n" +
        `Specify ranges manually, e.g.: node scripts/retrim.ts ${opts.slug} --cut 0-62 --cut 17:41.96-19:38.18`,
    )
  }

  log(`   reference: ${resolved.info.transcript.type} ${resolved.info.transcript.url}`)
  masterVtt = usableMaster(await getText(resolved.info.transcript.url))
  if (!masterVtt)
    die(
      `The publisher transcript (${resolved.info.transcript.type}) holds no captions, so there is no alignment reference.\n` +
        `Specify ranges manually, e.g.: node scripts/retrim.ts ${opts.slug} --cut 0-62 --cut 17:41.96-19:38.18`,
    )

  const trimmedBefore = Boolean(meta.adCuts)
  log(
    trimmedBefore
      ? "   index.mp3 was trimmed before, so its timeline is not index.source.vtt's; seams stay on whisper's cue boundaries"
      : "▸ moving each ad seam onto the audio …",
  )
  const plan = planAdCuts({
    audioPath: mp3Path,
    vtt: whisperVtt,
    masterVtt,
    duration: delivered,
    align: !trimmedBefore,
  })
  for (const line of plan.aligned) log(`   ${line}`)
  for (const line of plan.unaligned) warn(line)
  cuts = plan.cuts
  isAd = plan.isAd
  if (!cuts.length)
    die("No ad ranges detected (master and delivered text match closely). Use --cut if there really are ads.")

  /*
   * Self-check: total trimmed duration should be ≈ delivered − feed-declared, i.e. exactly what DAI
   * added. This is the DAI detector in ingest.ts run in reverse. A mismatch means the ranges are
   * wrong — better to not trim at all than to write a half-correct result.
   */
  if (feedDeclared == null) {
    warn("Feed declares no duration, so no self-check is possible. Verify the ranges below by hand, or use --cut.")
  } else {
    const expected = delivered - feedDeclared
    const gap = Math.abs(totalCutSeconds(cuts) - expected)
    log(
      `   self-check: cut ${totalCutSeconds(cuts).toFixed(2)}s / expected ${expected.toFixed(2)}s / delta ${gap.toFixed(2)}s`,
    )
    if (gap > opts.tolerance) {
      die(
        `Self-check failed (delta ${gap.toFixed(2)}s > tolerance ${opts.tolerance}s); trimming abandoned.\n` +
          "Relax it with --tolerance, or specify ranges manually with --cut.",
      )
    }
  }
}

log("▸ ranges to cut:")
for (const [s, e] of cuts) log(`   ${fmt(s)} → ${fmt(e)}   ${(e - s).toFixed(2)}s`)

const keep = keepRanges(cuts, delivered)
const expectedDuration = delivered - totalCutSeconds(cuts)
log(`▸ keeping ${keep.length} range(s); expected trimmed duration ${expectedDuration.toFixed(2)}s`)

/* ── Captions: split into sentences on the delivered timeline first, then shift ── */

const trimmed = cutSentences(cues, isAd, cuts, masterVtt)
for (const line of trimmed.warnings) warn(line)
const shifted = trimmed.sentences
if (!shifted.length) die("No sentences left after cutting — are the ranges wrong?")
log(`▸ captions: kept ${shifted.length} lines, dropped ${trimmed.dropped} ad lines`)
log(`   first line ${shifted[0].startTime}  ${shifted[0].text.slice(0, 60)}`)

if (masterVtt) {
  const seams = seamReport(checkSeams(trimmed.kept, cuts, masterVtt))
  for (const line of seams.lines) {
    if (seams.ok) log(`▸ ${line}`)
    else warn(line)
  }
}

if (opts.dryRun) {
  log("\n(--dry-run: nothing was written)")
  process.exit(0)
}

/* ── Write to disk ── */

const actual = await replaceAudio(keep, expectedDuration)
writeCsv(join(dir, "index.csv"), shifted)
const { nextMeta, row } = writeMeta({
  actual,
  // Original delivered duration — together with adCuts this is a complete two-way mapping;
  // index.source.vtt still corresponds to this timeline
  sourceDurationSeconds: meta.sourceDurationSeconds ?? Math.round(delivered),
  // Ranges cut from the **delivered** timeline. Bound to this file on disk; invalid after re-downloading.
  adCuts: cuts.map(([s, e]) => [Number(s.toFixed(3)), Number(e.toFixed(3))]),
})

log(`\n✓ ${dir}`)
log(`  index.mp3    ${expectedDuration.toFixed(0)}s → measured ${actual.toFixed(0)}s`)
log(`  index.csv    ${shifted.length} lines  (${shifted[0].startTime} → ${shifted.at(-1)!.endTime})`)
log(`  index.json   durationSeconds=${Math.round(actual)}  adCuts=${JSON.stringify(nextMeta.adCuts)}`)
if (row) log(`  list duration=${row.duration}`)

async function replaceAudio(keep, expectedDuration) {
  /*
   * index.mp3 is about to be overwritten in place, so a recoverable copy has to exist first: R2 holding
   * these exact bytes at `audioURL`. Recovery from a bad run is
   * `git checkout` of the episode's files (which puts `audioURL` back) then `pull-audio.ts <slug> --force`
   * while that object is still there; index.untrimmed.mp3 after.
   *
   * A new episode that was never uploaded or committed has no R2 copy yet; its copy is
   * index.untrimmed.mp3 beside it, and recovery is copying that back.
   */
  let backup
  try {
    backup = await ensureBackup(opts.slug, mp3Path, { keepLocal: opts.keepUntrimmed })
  } catch (e) {
    die((e as Error).message)
  }
  log(
    backup.plan === "r2"
      ? `▸ backup confirmed in R2 (${backup.verifiedBy})${backup.path ? `; original kept at ${backup.path}` : ""}`
      : `▸ never uploaded; backup kept at ${backup.path}`,
  )

  /* Staged in the episode directory, not tmpdir(): see the same note in align.ts — a cross-filesystem
   * rename throws EXDEV, and after the R2 upload below that would leave production silently misaligned. */
  const tmpOut = join(dir, `.index.retrim.${process.pid}.mp3`)
  try {
    const actual = trimAudio(mp3Path, tmpOut, keep)
    const drift = Math.abs(actual - expectedDuration)
    log(
      `▸ trimmed; measured ${actual.toFixed(2)}s (expected ${expectedDuration.toFixed(2)}s, frame-boundary drift ${drift.toFixed(3)}s)`,
    )
    if (drift > 1)
      die(`Measured duration is off by ${drift.toFixed(2)}s (> 1s); treating the trim as failed and aborting`)

    /*
     * Upload before replacing the local file. Trimming changes the duration, so index.csv describing the
     * new timeline while R2 still serves the old audio offsets every caption in production, with nothing
     * to report it. Uploading from the staging file means a failure here has touched neither index.mp3
     * nor index.csv, so re-running is the entire fix.
     */
    if (backup.plan === "r2" && !opts.upload) {
      warn(
        `--no-upload: audioURL still names the old audio. From this checkout, before committing, run push-audio.ts ${opts.slug} --force.`,
      )
    } else if (backup.plan === "r2") {
      try {
        const up = await uploadAudio(tmpOut, audioKeyFor(opts.slug, tmpOut))
        uploadedURL = up.url
        log(`▸ uploaded ${(up.bytes / 1e6).toFixed(1)}MB to ${up.url}  (etag ${up.etag.slice(0, 8)}…)`)
      } catch (e) {
        die(
          `R2 upload failed: ${(e as Error).message}\n  Nothing was changed — index.mp3 and index.csv are untouched. Re-run.`,
        )
      }
    }

    renameSync(tmpOut, mp3Path)
    return actual
  } finally {
    rmSync(tmpOut, { force: true })
  }
}

function writeMeta({ actual, sourceDurationSeconds, adCuts }) {
  const nextMeta = {
    ...meta,
    ...(uploadedURL && { audioURL: uploadedURL }),
    durationSeconds: Math.round(actual),
    sourceDurationSeconds,
    adCuts,
  }
  writeFileSync(metaPath, `${JSON.stringify(nextMeta, null, 2)}\n`)

  /*
   * Both list fields, always. `duration` is a display string; `durationSeconds` is the number the home
   * page computes with — remaining time, the progress bar, "finished". Writing only the first hides the
   * drift, because the string rounds: a 182s cut left "77m" correct and `durationSeconds` three minutes
   * long, so the pill overstated what was left and the episode could never register as finished.
   * episode-data.test.ts pins the two together now.
   */
  const listPath = join(OUT_ROOT, "index.json")
  const list = JSON.parse(readFileSync(listPath, "utf-8"))
  const row = list.find(e => e.slug === opts.slug)
  if (row) {
    row.duration = `${Math.round(actual / 60)}m`
    row.durationSeconds = Math.round(actual)
    writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`)
  }
  return { nextMeta, row }
}

async function cutTrimmedEpisode() {
  const csvPath = join(dir, "index.csv")
  const wordsPath = join(dir, "index.words.json")
  const current = ffprobeDuration(mp3Path)
  const cuts = clampCuts(
    [...opts.trimmedCuts].sort((a, b) => a[0] - b[0]),
    current,
  )
  if (cuts.length !== opts.trimmedCuts.length)
    die(`A --trimmed-cut range lies past the end of the audio (${current.toFixed(2)}s)`)
  const priorCuts = meta.adCuts ?? []
  const sourceDurationSeconds = meta.sourceDurationSeconds ?? Math.round(current)
  log(`▸ ${opts.slug}`)
  log(`   current audio measured at ${current.toFixed(2)}s; cutting on this (trimmed) timeline`)

  const sentences = readCsv(csvPath)
  const words = existsSync(wordsPath) ? JSON.parse(readFileSync(wordsPath, "utf-8")) : null
  let result
  try {
    result = cutTrimmed({ sentences, words, cuts, priorCuts, joins: opts.joins })
  } catch (e) {
    die((e as Error).message)
  }

  log("▸ ranges to cut:")
  for (const [s, e] of cuts) log(`   ${fmt(s)} → ${fmt(e)}   ${(e - s).toFixed(2)}s`)
  const expectedDuration = current - totalCutSeconds(cuts)
  log(`▸ expected duration ${expectedDuration.toFixed(2)}s`)
  log(`▸ adCuts ${JSON.stringify(priorCuts)}\n      → ${JSON.stringify(result.adCuts)}`)

  const gone = new Set(result.dropped.map(d => d.line))
  const keptAt = sentences.map((_, i) => i).filter(i => !gone.has(i))
  const touched = keptAt
    .map((i, k) => ({ before: sentences[i], after: result.sentences[k], i }))
    .filter(({ before }) =>
      cuts.some(([s, e]) => {
        const [a, b] = [before.startTime, before.endTime].map(timestampToSeconds)
        return a < e && b > s
      }),
    )
  log(`▸ lines touching a cut (every other line moves by what was cut before it):`)
  for (const { before, after, i } of touched) {
    log(
      `   line ${i + 1}  ${before.startTime}–${before.endTime} → ${after.startTime}–${after.endTime}  ${before.text.slice(0, 50)}`,
    )
    const was = words?.words?.[before.text]
    if (was) log(`     words ${JSON.stringify(was)} → ${JSON.stringify(result.words.words[after.text] ?? null)}`)
  }
  for (const { line, text } of result.dropped) log(`   line ${line + 1} removed  ${text.slice(0, 70)}`)
  for (const { line, from, to } of result.retexted)
    log(`   line ${line + 1} now reads «${to.slice(0, 70)}»\n      was «${from.slice(0, 70)}»`)
  log(`   first line ${result.sentences[0].startTime}  ${result.sentences[0].text.slice(0, 60)}`)

  if (opts.dryRun) {
    log("\n(--dry-run: nothing was written)")
    return
  }

  const actual = await replaceAudio(keepRanges(cuts, current), expectedDuration)
  writeCsv(csvPath, result.sentences)
  if (result.words) writeFileSync(wordsPath, `${JSON.stringify(result.words, null, 0)}\n`)
  const zhPath = join(dir, TRANSLATION_FILE)
  if (existsSync(zhPath) && (result.dropped.length || result.retexted.length)) {
    const zh = JSON.parse(readFileSync(zhPath, "utf-8"))
    const texts = new Set(result.sentences.map(r => r.text))
    const translations = Object.fromEntries(Object.entries(zh.translations).filter(([k]) => texts.has(k)))
    writeFileSync(zhPath, `${JSON.stringify({ ...zh, translations }, null, 2)}\n`)
    log(
      `  ${TRANSLATION_FILE}  ${Object.keys(zh.translations).length - Object.keys(translations).length} translation(s) removed`,
    )
  }
  const { nextMeta, row } = writeMeta({ actual, sourceDurationSeconds, adCuts: result.adCuts })

  const declared = sourceDurationSeconds - totalCutSeconds(nextMeta.adCuts)
  log(`\n✓ ${dir}`)
  log(`  index.mp3    ${expectedDuration.toFixed(2)}s → measured ${actual.toFixed(2)}s`)
  log(
    `  index.csv    ${result.sentences.length} lines  (${result.sentences[0].startTime} → ${result.sentences.at(-1).endTime})`,
  )
  log(
    `  index.json   durationSeconds=${nextMeta.durationSeconds}  sourceDurationSeconds − Σ adCuts = ${declared.toFixed(2)}`,
  )
  if (row) log(`  list duration=${row.duration}`)
}
