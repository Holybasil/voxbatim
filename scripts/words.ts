#!/usr/bin/env node

/**
 * Word-level timestamps for an **already-ingested** episode, written to index.words.json.
 *
 * Usage:
 *   node scripts/words.ts <slug> [--dry-run] [--force | --fill | --openings]
 *
 * Purely additive: it reads index.csv and never writes it. The sentences stay exactly as they are,
 * which is the whole point — re-splitting them would orphan every saved expression, since a unit is
 * anchored by its sentence text and nothing can regenerate one.
 *
 * It transcribes **the local index.mp3**, which is the exact file being served, so the word times
 * land on the trimmed timeline index.csv already uses. index.source.vtt is on the *untrimmed*
 * timeline and is neither read nor written here; nothing this script produces is a source VTT.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

import { MODEL_PATH } from "./lib/ad-seams.ts"
import { alignWords, splitWords } from "./lib/align-words.ts"
import { readCsv } from "./lib/csv.ts"
import { timestampToSeconds } from "./lib/vtt-to-sentences.ts"
import { CACHE_FILE, cachedTranscription, decodingArgs } from "./lib/whisper-cache.ts"
import { whisperPrompt } from "./lib/whisper-prompt.ts"
import { wordsFromTranscription } from "./lib/whisper-words.ts"
import { appleByRow, offsetsByRow, wordTimesFile } from "./lib/word-times.ts"

const OUT_ROOT = "public/podcast-folder"
/**
 * The DTW preset, dots and all. `large-v3-turbo` with hyphens is rejected outright, which at least
 * fails loudly; the failure that does not is flash attention, handled by -nfa in decodingArgs.
 */
const DTW_PRESET = "large.v3.turbo"

const log = (...a: unknown[]) => console.log(...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

interface Options {
  slug: string | null
  dryRun: boolean
  force: boolean
  fill: boolean
  openings: boolean
}

function parseArgs(argv: string[]) {
  const opts: Options = { slug: null, dryRun: false, force: false, fill: false, openings: false }
  for (const a of argv) {
    if (a === "--dry-run") opts.dryRun = true
    else if (a === "--force") opts.force = true
    else if (a === "--fill") opts.fill = true
    else if (a === "--openings") opts.openings = true
    else if (!a.startsWith("--") && !opts.slug) opts.slug = a
    else die(`Unrecognized argument: ${a}`)
  }
  if (!opts.slug) die("Missing slug\nUsage: node scripts/words.ts <slug> [--dry-run] [--force | --fill | --openings]")
  if (Number(opts.fill) + Number(opts.force) + Number(opts.openings) > 1)
    die("--fill, --force and --openings write different things — pass one")
  return opts as Options & { slug: string }
}

const opts = parseArgs(process.argv.slice(2))

const dir = join(OUT_ROOT, opts.slug)
const mp3Path = join(dir, "index.mp3")
const csvPath = join(dir, "index.csv")
const metaPath = join(dir, "index.json")
const wordsPath = join(dir, "index.words.json")

if (!existsSync(dir)) die(`No such episode: ${dir}`)
for (const p of [csvPath, metaPath]) if (!existsSync(p)) die(`Missing ${p}`)
// The mp3 is gitignored, so a fresh clone simply has none — say what to do rather than what is wrong.
if (!existsSync(mp3Path)) die(`Missing ${mp3Path}\n   Run: node scripts/pull-audio.ts ${opts.slug}`)
if ((opts.fill || opts.openings) && !existsSync(wordsPath))
  die(`${wordsPath} does not exist, so there is nothing to change — drop --fill / --openings`)
if (existsSync(wordsPath) && !opts.force && !opts.fill && !opts.openings && !opts.dryRun)
  die(`${wordsPath} already exists — pass --fill to time only the lines it lacks, or --force to replace it`)
if (!existsSync(MODEL_PATH)) die(`Missing whisper model at ${MODEL_PATH}`)

const list = JSON.parse(readFileSync(join(OUT_ROOT, "index.json"), "utf-8"))
const listEntry = list.find(e => e.slug === opts.slug)
const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
const sentences = readCsv(csvPath)
const existing = opts.fill || opts.openings ? JSON.parse(readFileSync(wordsPath, "utf-8")) : null
const existingRows = existing ? offsetsByRow(sentences, existing) : null
const appleRows = existing ? appleByRow(sentences, existing) : sentences.map(() => false)

log(`▸ ${opts.slug}`)
log(`   ${sentences.length} sentences, ${sentences.reduce((n, s) => n + splitWords(s.text).length, 0)} words to time`)

/* ── Transcribe ── */

const cachePath = join(dir, CACHE_FILE)
const readCache = () => {
  try {
    return JSON.parse(readFileSync(cachePath, "utf-8"))
  } catch {
    return null
  }
}
const whisperCli = () => {
  const which = spawnSync("which", ["whisper-cli"], { encoding: "utf-8" })
  if (which.status !== 0) die("whisper-cli is not on PATH")
  return realpathSync(which.stdout.trim())
}

const work = mkdtempSync(join(tmpdir(), "voxbatim-words-"))
let transcription
let fresh: Record<string, unknown> | null = null
try {
  const wav = join(work, "audio.wav")
  log("🎛  ffmpeg → 16kHz mono wav …")
  const ff = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", mp3Path, "-ar", "16000", "-ac", "1", wav], {
    stdio: "inherit",
  })
  if (ff.error || ff.status !== 0) die(`ffmpeg failed${ff.error ? `: ${ff.error.message}` : ` (exit ${ff.status})`}`)

  /*
   * The prompt ingest decoded under, when it recorded one.
   *
   * It is a *decoding input*: a different prompt is a different transcript. Measured 2026-08-07 on
   * `on-point-on-brand`, a reconstructed prompt moves **3.51% of the words** — more than turning
   * flash attention off does (3.02%) — and every one of those is divergence `align-words.ts` then
   * has to absorb. Using the stored one removes that whole source.
   *
   * Episodes ingested before `whisperPrompt` was stored have none and cannot get one back, so the
   * old reconstruction stays as the fallback. It is a guess, and it is why the aligner exists.
   */
  const prompt = meta.whisperPrompt ?? whisperPrompt(listEntry?.publisher ?? meta.name)
  const args = decodingArgs({ prompt, dtwPreset: DTW_PRESET })
  const inputs = {
    audio: createHash("md5").update(readFileSync(wav)).digest("hex"),
    whisperCli: whisperCli(),
    model: { file: basename(MODEL_PATH), bytes: statSync(MODEL_PATH).size },
    args,
  }
  const cached = cachedTranscription(readCache(), inputs)

  if (cached.whisper) {
    transcription = cached.whisper
    log(`♻️  reusing ${cachePath}: same audio, whisper-cli, model and settings, so whisper would repeat itself`)
  } else {
    if (existsSync(cachePath)) log(`   ${cachePath} is from another run (${cached.changed.join(", ")} changed)`)
    const outBase = join(work, "out")
    log(`🗣  whisper (word timestamps, dtw ${DTW_PRESET}, flash attention off) … this is the slow step`)
    const whisper = spawnSync("whisper-cli", ["-m", MODEL_PATH, "-f", wav, ...args, "-of", outBase], {
      stdio: "inherit",
    })
    if (whisper.error || whisper.status !== 0)
      die(`whisper-cli failed${whisper.error ? `: ${whisper.error.message}` : ` (exit ${whisper.status})`}`)

    const jsonPath = `${outBase}.json`
    if (!existsSync(jsonPath)) die("whisper produced no json")
    transcription = JSON.parse(readFileSync(jsonPath, "utf-8"))
    fresh = { inputs, savedAt: new Date().toISOString(), whisper: transcription }
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

// Throws when any token carries t_dtw < 0 — the one symptom of flash attention having silenced DTW.
const words = wordsFromTranscription(transcription.transcription)
log(`   whisper produced ${words.length} words`)

if (fresh) {
  writeFileSync(`${cachePath}.tmp`, JSON.stringify(fresh))
  renameSync(`${cachePath}.tmp`, cachePath)
  log(`   saved to ${cachePath}; --fill and a re-alignment reuse it instead of running whisper again`)
}

const whisperModel = transcription.model?.type ?? basename(MODEL_PATH)
if (existing && (existing.whisperModel !== whisperModel || existing.dtwPreset !== DTW_PRESET))
  die(
    `${wordsPath} records ${existing.whisperModel} / ${existing.dtwPreset}, this run is ${whisperModel} / ${DTW_PRESET} — ` +
      `one file cannot describe both. Use --force to replace it`,
  )

/* ── Align onto the sentences that are already shipped ── */

const result = alignWords(sentences, words, { fuzzyGaps: true })
const { stats } = result
const aligned = result.offsets
const rowIndices = sentences.map((_, i) => i)

log("")
log(`   sentences timed  ${stats.accepted} / ${stats.sentences}  (${((stats.coverage ?? 0) * 100).toFixed(1)}%)`)
log(`   words matched    ${stats.matched} / ${stats.tokens}  (${((stats.matched / stats.tokens) * 100).toFixed(1)}%)`)
if (stats.repeatedLines)
  log(`   repeated lines   ${stats.repeated} / ${stats.repeatedLines} timed, not counted in the coverage above`)

const filled: (number[] | null)[] = opts.fill
  ? aligned.map((offsets, i) => (existingRows![i] ? null : offsets))
  : aligned.map(() => null)
const reopened: (number[] | null)[] = aligned.map(() => null)
if (opts.openings)
  for (const head of result.heads.filter(h => h.trusted)) {
    const old = existingRows![head.index]
    const fresh = aligned[head.index]!
    if (old && !appleRows[head.index] && fresh.every((ms, k) => ms >= 0 || old[k] === 0))
      reopened[head.index] = old.map((ms, k) => (fresh[k] < 0 ? fresh[k] : ms))
  }
const added = opts.openings ? reopened : filled
const addedCount = added.filter(Boolean).length
const timed = existingRows ? existingRows.map((offsets, i) => added[i] ?? offsets) : aligned

const previous = existing ?? (existsSync(wordsPath) ? JSON.parse(readFileSync(wordsPath, "utf-8")) : null)
if (previous) {
  const before = existingRows ?? offsetsByRow(sentences, previous)
  const shared = rowIndices.filter(i => before[i] && aligned[i])
  const reproduced = new Set(shared.filter(i => aligned[i]!.every((ms, k) => ms === before[i][k])))
  const opened = new Set(
    shared.filter(i => !reproduced.has(i) && before[i].every((ms, k) => ms === Math.max(0, aligned[i]![k]))),
  )
  const changed = shared.filter(i => !reproduced.has(i) && !opened.has(i))
  const deltas = shared.flatMap(i => aligned[i]!.map((ms, k) => Math.abs(ms - before[i][k]))).sort((a, b) => a - b)
  const quantile = q => deltas[Math.min(deltas.length - 1, Math.floor(q * deltas.length))]
  log("")
  log(`   existing lines   ${before.filter(Boolean).length}, of which this run also timed ${shared.length}`)
  log(`     reproduced exactly  ${reproduced.size} / ${shared.length}`)
  log(`     opening now trusted ${opened.size} / ${shared.length}`)
  log(`     otherwise changed   ${changed.length} / ${shared.length}`)
  for (const i of changed) log(`       ${sentences[i].startTime}  ${JSON.stringify(sentences[i].text.slice(0, 72))}`)
  if (deltas.length)
    log(`     per-word |Δ|        median ${quantile(0.5)}ms, p95 ${quantile(0.95)}ms, max ${deltas.at(-1)}ms`)
  if (opts.fill) {
    log(`   filled           ${addedCount} line(s) that had no times`)
    for (const i of rowIndices.filter(i => filled[i]))
      log(`     ${sentences[i].startTime}  ${JSON.stringify(sentences[i].text.slice(0, 72))}`)
  } else if (opts.openings) {
    const declined = result.heads.filter(h => h.trusted && !reopened[h.index])
    log(`   reopened         ${addedCount} line(s): only the words held at 0 change`)
    if (declined.length)
      log(`   not reopened     ${declined.length} trusted line(s) whose existing entry does not open at 0`)
    for (const i of rowIndices.filter(i => reopened[i]))
      log(`     ${sentences[i].startTime}  ${reopened[i]![0]}ms  ${JSON.stringify(sentences[i].text.slice(0, 64))}`)
  } else {
    const lost = rowIndices.filter(i => before[i] && !aligned[i])
    log(`   no longer timed  ${lost.length} line(s)`)
    for (const i of lost) log(`     ${JSON.stringify(sentences[i].text.slice(0, 72))}`)
  }
}

/*
 * index.csv's boundaries are interpolated by character offset inside a whisper cue, so they drift
 * from the audio — and a word timed past the end of its own line can never be highlighted, because
 * the line stops being current first. Nothing could see that before word times existed. Say so
 * loudly: episode-data.test.ts enforces it, so leaving this unrun leaves the suite red.
 */
const overrunning = sentences.filter((s, i) => {
  const offsets = timed[i]
  return offsets && offsets.at(-1) > (timestampToSeconds(s.endTime) - timestampToSeconds(s.startTime)) * 1000
})
const written = opts.fill ? filled : opts.openings ? existingRows : aligned
const opening = result.heads.filter(h => written[h.index])
const trusted = opening.filter(h => h.trusted)
const held = opening.filter(h => !h.trusted)
if (overrunning.length) {
  log("")
  log(`   ${overrunning.length} line(s) have words timed past their own end — those words can never light.`)
}
if (opening.length) {
  log("")
  log(
    `   ${opening.length} line(s) have first words timed before their own start: ${trusted.length} trusted, ` +
      `${held.length} held at 0`,
  )
  for (const h of held.filter(h => h.rawMs <= -1000))
    log(
      `     held  ${sentences[h.index].startTime}  ${h.rawMs}ms  ${JSON.stringify(sentences[h.index].text.slice(0, 60))}`,
    )
}
if (overrunning.length || trusted.length)
  log(`   Fix the caption boundaries with:  node scripts/retime.ts ${opts.slug} --dry-run`)

const declinedAt = new Map(result.declined.map(d => [d.index, d]))
const why = d => {
  if (!d) return "not aligned"
  if (d.reason === "low-match") return `${d.hits} of ${d.matchable} words matched`
  if (d.reason === "out-of-window") return `matched outside the line's own time`
  if (d.reason === "no-words") return "no word to match"
  return d.reason
}
const untimed = rowIndices.filter(i => !timed[i])
if (untimed.length) {
  log("")
  log(`   ${untimed.length} sentence(s) left untimed — these fall back to whole-sentence highlighting:`)
  for (const i of untimed)
    log(
      `     ${sentences[i].startTime}  ${why(declinedAt.get(i)).padEnd(36)}  ${JSON.stringify(sentences[i].text.slice(0, 72))}`,
    )
}

for (const w of result.warnings) console.warn(`⚠  ${w}`)

// Never write a partially-correct result: below the coverage floor the file is not "mostly right",
// it is evidence that something systemic is wrong — most likely a different timeline.
if (!result.ok) die("refusing to write index.words.json")

if (existing && !addedCount) {
  log("")
  log(`→ nothing to ${opts.openings ? "reopen" : "fill"}, ${wordsPath} not written`)
  process.exit(0)
}

if (opts.dryRun) {
  log("")
  log(`→ dry run, ${wordsPath} not written`)
  process.exit(0)
}

/* ── Write ── */

const payload = wordTimesFile(
  sentences,
  timed,
  existing ?? {
    // From the envelope, not from the flag: this records what whisper loaded, not what was asked for.
    whisperModel,
    dtwPreset: DTW_PRESET,
  },
  appleRows,
)
const staging = `${wordsPath}.tmp`
writeFileSync(staging, `${JSON.stringify(payload, null, 0)}\n`)
renameSync(staging, wordsPath)

log("")
log(`✓ wrote ${wordsPath} (${(readFileSync(wordsPath).length / 1024).toFixed(0)}KB)`)
if (!existing && untimed.length)
  log(
    `   ${untimed.length} line(s) untimed — time them from Apple first:  node scripts/apple-words.ts ${opts.slug} --dry-run`,
  )
