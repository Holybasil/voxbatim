#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/add-episode.ts <apple-podcasts-episode-url>
 *   node scripts/add-episode.ts <slug> [--stop-after <step>]
 *
 * --stop-after ends the run once that step is done, to rehearse part of the pipeline.
 */
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { HAS_TRANSLATION, TRANSLATION_FILE } from "../shared/language.ts"
import { AD_CHECK_FILE, AD_PROPOSAL_FILE, audioFingerprint } from "./lib/ad-check.ts"
import { hearWindow } from "./lib/ad-seams.ts"
import {
  CONCURRENT,
  EDGE_TRIM_MIN_SECONDS,
  type HeardSource,
  STEPS,
  type StepState,
  adoptAdVerdict,
  claudeMissingStep,
  commitBlockers,
  decodeProblems,
  heardStretch,
  hearingWindow,
  ingestSignals,
  keepsLocalBackup,
  lateStarts,
  mismatchJudgments,
  missedContext,
  nextStep,
  placeLeftAds,
  readContext,
  resumeState,
  retextBatch,
  retextResult,
  retimeSignals,
  reviewPicks,
  runawayJudgment,
  selectedRecord,
  sponsorFacts,
  sponsorsToCut,
  strayEntries,
  trimPlan,
  uncaptionedSpeech,
  unheardTail,
  unsettled,
  withoutTail,
} from "./lib/add-episode.ts"
import { TRANSCRIPT_FILE, appleOnOurClock, parseTtml, sameDelivery } from "./lib/apple-transcript.ts"
import { formatTokens } from "./lib/claude-cli.ts"
import { readCsv, writeCsv } from "./lib/csv.ts"
import { appPosition, sentenceLengthPer10Min } from "./lib/decode-runaway.ts"
import { type DroppedFill, renderCaptionsReport, renderNightReport } from "./lib/episode-report.ts"
import { parseAppleUrl } from "./lib/feed.ts"
import { parkedBranch } from "./lib/night-push.ts"
import { LOCAL_BACKUP, isCommitted, isConfigured } from "./lib/r2.ts"
import { appleOff } from "./lib/retime-captions.ts"
import type { Span } from "./lib/silence.ts"
import { SPONSORS_FILE, appleSentencesOutside } from "./lib/sponsor-segments.ts"
import { timestampToSeconds } from "./lib/vtt-to-sentences.ts"
import { CACHE_FILE } from "./lib/whisper-cache.ts"
import { wordsFromTranscription } from "./lib/whisper-words.ts"
import { appleByRow, offsetsByRow } from "./lib/word-times.ts"

const OUT_ROOT = "public/podcast-folder"
const RUNS = "routine/runs"

type Signals = ReturnType<typeof ingestSignals>

interface Step extends StepState {
  startedAt?: string
  endedAt?: string
  notes?: string[]
}

interface RunData {
  runaway?: Signals["runaway"]
  redecoded?: Signals["redecoded"]
  dai?: boolean
  seams?: string[]
  unalignedSeams?: string[]
  adsNotCut?: string[]
  adVerdict?: { verdict: string; audio: ReturnType<typeof audioFingerprint>; [key: string]: unknown }
  parked?: string
  sponsorsError?: string | null
  sponsorCut?: boolean
  sponsorCutError?: string | null
  trim?: ReturnType<typeof trimPlan> & { trimmed: boolean; heldBack: string[] }
  retext?: ReturnType<typeof retextResult>
  dropped?: DroppedFill & { problem: string | null; applied: number; wordTimesDropped: number }
  fill?: boolean
  tail?: { from: number; lines: string[] } | null
  retime?: ReturnType<typeof retimeSignals> | null
  appleWords?: {
    problem?: string | null
    reopened?: number
    partial?: number
    closed?: number
    split?: number
  } | null
  heardStretches?: NonNullable<ReturnType<typeof heardStretch>>[]
  translateTokens?: string
  testedAt?: string
  read?: ReturnType<typeof reviewPicks>
  commit?: string
  commitBlockers?: string[]
}

interface RunState {
  slug: string
  url?: string
  date: string
  nightDir?: string
  startedAt: string
  resumedAt?: string
  steps: Record<string, Step>
  judgments: string[]
  resolved: string[]
  data: RunData
}

interface RunResult {
  code: number | null
  out: string
  stdout: string
}

interface RecognitionSource {
  label: string
  lines: { start: number; text: string }[]
}

const progress = (msg: string) => console.error(`▸ ${msg}`)
const fail: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

function run(cmd: string, args: string[], logPath: string, { stdoutPath }: { stdoutPath?: string } = {}) {
  return new Promise<RunResult>(resolve => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    let stdout = ""
    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", c => {
      stdout += c
      out += c
    })
    child.stderr.on("data", c => (out += c))
    child.on("close", code => {
      writeFileSync(logPath, out)
      if (stdoutPath) writeFileSync(stdoutPath, stdout)
      resolve({ code, out, stdout })
    })
  })
}

const tail = (text: string, n = 8) => text.trim().split("\n").slice(-n).join("\n")
const lastJsonLine = (stdout: string) => JSON.parse(stdout.trim().split("\n").at(-1)!)
const now = () => new Date().toISOString()
const localDate = () => new Date().toLocaleDateString("sv")

const arg = process.argv[2]
if (!arg) fail("Usage: node scripts/add-episode.ts <apple-podcasts-episode-url | slug> [--stop-after <step>]")
const stopAfterAt = process.argv.indexOf("--stop-after")
const stopAfter = stopAfterAt === -1 ? null : process.argv[stopAfterAt + 1]
if (stopAfterAt !== -1 && !STEPS.includes(stopAfter!)) fail(`--stop-after needs one of: ${STEPS.join(", ")}`)

function writeSelected(names: { url: string; title?: string; show?: string }) {
  const night = process.env.VOXBATIM_NIGHT_DIR
  if (!night) return
  mkdirSync(night, { recursive: true })
  const path = join(night, "selected.json")
  const prev = existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : null
  writeFileSync(path, `${JSON.stringify(selectedRecord(prev, { ...names, now: now() }), null, 2)}\n`)
}

function episodeNames(s: string) {
  const metaPath = join(OUT_ROOT, s, "index.json")
  if (!existsSync(metaPath)) return {}
  const entry = JSON.parse(readFileSync(join(OUT_ROOT, "index.json"), "utf-8")).find(e => e.slug === s)
  return { title: JSON.parse(readFileSync(metaPath, "utf-8")).name, show: entry?.publisher ?? "" }
}

let slug: string
let state: RunState
let runDir: string

const statePathFor = (s: string) => join(RUNS, s, "state.json")
const save = () => writeFileSync(join(runDir, "state.json"), `${JSON.stringify(state, null, 2)}\n`)

if (/^https?:\/\//.test(arg)) {
  if (!isConfigured())
    fail("R2 is not configured; the audio would have nowhere to go. See README.md, Preparation, the Store audio row.")
  mkdirSync(RUNS, { recursive: true })
  const ingestLog = join(RUNS, `ingest-${process.pid}.log`)
  const startedAt = now()
  writeSelected({ url: arg })
  progress("ingest")
  const r = await run("node", ["scripts/ingest.ts", arg], ingestLog)
  const signals = ingestSignals(r.out)
  if (!signals.slug) fail(`ingest stopped before it chose a slug:\n${tail(r.out)}`)
  slug = signals.slug
  writeSelected({ url: arg, ...episodeNames(slug) })
  runDir = join(RUNS, slug)
  mkdirSync(runDir, { recursive: true })
  for (const f of [AD_CHECK_FILE, AD_PROPOSAL_FILE]) rmSync(join(runDir, f), { force: true })
  renameSync(ingestLog, join(runDir, "ingest.log"))
  state = {
    slug,
    url: arg,
    date: localDate(),
    nightDir: process.env.VOXBATIM_NIGHT_DIR || runDir,
    startedAt,
    steps: {},
    judgments: [],
    resolved: [],
    data: {},
  }
  const step = { startedAt, endedAt: now(), notes: signals.notes }
  const decode =
    r.code !== 0
      ? []
      : signals.runaway
        ? [runawayJudgment(signals.runaway)]
        : decodeProblems(readCsv(join(OUT_ROOT, slug, "index.csv")))
  if (r.code !== 0) state.steps.ingest = { ...step, status: "failed", notes: [tail(r.out)] }
  else if (signals.adsNotCut.length || decode.length)
    state.steps.ingest = {
      ...step,
      status: "needs-judgment",
      judgments: [...decode, ...signals.adsNotCut.map(s => `ads not cut: ${s}`)],
    }
  else state.steps.ingest = { ...step, status: "done" }
  if (r.code === 0 && signals.runaway) state.data.runaway = signals.runaway
  if (r.code === 0 && signals.redecoded) state.data.redecoded = signals.redecoded
  state.data.dai = signals.dai
  state.data.seams = signals.seams
  state.data.unalignedSeams = signals.unalignedSeams
  state.data.adsNotCut = signals.adsNotCut
  save()
} else {
  slug = arg
  runDir = join(RUNS, slug)
  if (!existsSync(statePathFor(slug))) fail(`No run for ${slug} in ${RUNS}; start one with its Apple Podcasts link`)
  const saved = JSON.parse(readFileSync(statePathFor(slug), "utf-8"))
  if (saved.data?.runaway)
    fail(
      `whisper's decode ran away on this episode and restarting did not help, so it cannot be resumed. Give it up: delete the ${parkedBranch(slug)} branch and add it to .claude/routine/declined.json (the "decode ran away" row of the stoppedAt table in the add-episode skill)`,
    )
  if (saved.data?.parked)
    fail(
      `this episode is parked on ${saved.data.parked}; on main, run node scripts/routine/hold-night.ts ${slug} --unpark first`,
    )
  state = resumeState(saved)
  const verdictPath = join(runDir, AD_CHECK_FILE)
  const mp3 = join(OUT_ROOT, slug, "index.mp3")
  try {
    state = adoptAdVerdict(state, existsSync(verdictPath) ? JSON.parse(readFileSync(verdictPath, "utf-8")) : null, () =>
      audioFingerprint(mp3),
    )
  } catch (e) {
    fail(
      `${verdictPath} cannot be used: ${(e as Error).message}; run ad-check.ts --verdict again on the index.mp3 there is now, by §3a of the add-episode skill`,
    )
  }
  state.resumedAt = now()
  save()
}

const dir = join(OUT_ROOT, slug)
const nightDir = state.nightDir ?? runDir
mkdirSync(nightDir, { recursive: true })
const reportPath = join(nightDir, "report.md")
const captionsReportPath = join(nightDir, "captions.md")
const summaryPath = join(nightDir, "summary.json")
const readPath = join(nightDir, "read.md")
rmSync(summaryPath, { force: true })
rmSync(readPath, { force: true })
const env = ["--env-file=.env.local"]
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf-8"))
const applyRetextBatch = (batchPath: string, logName: string) =>
  run(
    "node",
    [...env, "scripts/retext.ts", slug, "--batch", batchPath, "--unchecked-ok", "--apply"],
    join(runDir, logName),
  )

const STEP = {
  async apple() {
    const r = await run("node", ["scripts/apple-transcript.ts", slug], join(runDir, "apple.log"))
    return r.code === 0 ? { status: "done" } : { status: "partial", notes: [`no Apple transcript: ${tail(r.out, 2)}`] }
  },

  async sponsors() {
    if (state.steps.trim) {
      state.data.sponsorsError = "this episode was trimmed before sponsor reads were looked for"
      return { status: "done", notes: [`sponsor reads not looked for: ${state.data.sponsorsError}`] }
    }
    const out = join(runDir, SPONSORS_FILE)
    rmSync(out, { force: true })
    state.data.sponsorsError = null
    const r = await run("node", ["scripts/sponsors.ts", slug, "--out", out], join(runDir, "sponsors.log"))
    if (r.code === 0) return { status: "done" }
    const missing = claudeMissingStep(r.code)
    if (missing) return missing
    state.data.sponsorsError = tail(r.out, 2)
    return { status: "partial", notes: [`sponsor reads not looked for, nothing cut: ${state.data.sponsorsError}`] }
  },

  async trim() {
    const notes = await cutSponsorReads()
    const edge = await trimEdges()
    return { ...edge, notes: [...notes, ...(edge.notes ?? [])] }
  },

  async upload() {
    const r = await run("node", ["scripts/push-audio.ts", slug], join(runDir, "upload.log"))
    if (r.code !== 0) return { status: "failed", notes: [tail(r.out)] }
    if (!keepsLocalBackup(state)) rmSync(join(dir, LOCAL_BACKUP), { force: true })
    if (/CDN is still serving/.test(r.out))
      state.judgments.push("the CDN still serves the old file: purge it in the Cloudflare dashboard")
    return { status: "done" }
  },

  async words() {
    const r = await run("node", ["scripts/words.ts", slug], join(runDir, "words.log"))
    return r.code === 0 && existsSync(join(dir, "index.words.json"))
      ? { status: "done" }
      : { status: "partial", notes: [`no word times: ${tail(r.out, 2)}`] }
  },

  async captions() {
    const out = join(runDir, "captions.json")
    const r = await run("node", ["scripts/caption-check.ts", slug, "--json"], join(runDir, "captions.log"), {
      stdoutPath: out,
    })
    const missing = claudeMissingStep(r.code)
    if (missing) return missing
    try {
      readJson(out)
    } catch {
      return { status: "failed", notes: [tail(r.out)] }
    }
    return r.code === 0
      ? { status: "done" }
      : { status: "partial", notes: ["a batch failed three times; the report counts the lines left unchecked"] }
  },

  async retext() {
    if (isCommitted(slug))
      return {
        status: "failed",
        notes: ["this episode is already committed, so --unchecked-ok is not allowed; use the fix-captions skill"],
      }
    const batch = retextBatch(readJson(join(runDir, "captions.json")), slug)
    state.data.retext = { applied: 0, orphan: 0, refused: 0, unchecked: 0, translationsDropped: 0, wordTimesDropped: 0 }
    if (!batch.length) return { status: "done", notes: ["no captions to correct"] }
    const batchPath = join(runDir, "batch.json")
    writeFileSync(batchPath, `${JSON.stringify(batch, null, 2)}\n`)
    const r = await applyRetextBatch(batchPath, "retext.log")
    if (r.code !== 0) return { status: "failed", notes: [tail(r.out)] }
    state.data.retext = retextResult(r.out)
    return { status: "done" }
  },

  async dropped() {
    state.data.dropped = { problem: null, found: [], applied: 0, wordTimesDropped: 0 }
    const batchPath = join(runDir, "dropped.json")
    const r = await run(
      "node",
      ["scripts/dropped-words.ts", slug, "--batch", batchPath, "--json"],
      join(runDir, "dropped.log"),
    )
    if (r.code !== 0) return { status: "partial", notes: [`words whisper dropped were not checked: ${tail(r.out, 2)}`] }
    const out = lastJsonLine(r.stdout)
    state.data.dropped = { ...state.data.dropped, problem: out.problem, found: out.found }
    if (!out.lines) return { status: "done" }
    const a = await applyRetextBatch(batchPath, "dropped-retext.log")
    if (a.code !== 0) return { status: "failed", notes: [tail(a.out)] }
    const applied = retextResult(a.out)
    state.data.dropped = { ...state.data.dropped, applied: applied.applied, wordTimesDropped: applied.wordTimesDropped }
    return { status: "done" }
  },

  async fill() {
    state.data.fill = false
    const dropped = (state.data.retext?.wordTimesDropped ?? 0) + (state.data.dropped?.wordTimesDropped ?? 0)
    if (!dropped || !existsSync(join(dir, "index.words.json"))) return { status: "done" }
    const r = await run("node", ["scripts/words.ts", slug, "--fill"], join(runDir, "fill.log"))
    if (r.code !== 0) return { status: "partial", notes: [`words --fill added nothing: ${tail(r.out, 2)}`] }
    state.data.fill = true
    return { status: "done" }
  },

  async tail() {
    state.data.tail = null
    const csvPath = join(dir, "index.csv")
    const rows = readCsv(csvPath)
    const plan = unheardTail(
      rows.map(r => r.text),
      recognitionSources(),
    )
    if (!plan) return { status: "done" }
    if (plan.problem) {
      state.judgments.push(plan.problem)
      return { status: "done" }
    }
    const wordsPath = join(dir, "index.words.json")
    const zhPath = join(dir, TRANSLATION_FILE)
    const cut = withoutTail(rows, existsSync(wordsPath) ? readJson(wordsPath) : null, plan.from)
    writeCsv(csvPath, cut.rows)
    if (cut.wordsFile) writeFileSync(wordsPath, `${JSON.stringify(cut.wordsFile, null, 0)}\n`)
    if (existsSync(zhPath)) {
      const zh = readJson(zhPath)
      const kept = new Set(cut.rows.map(r => r.text))
      const translations = Object.fromEntries(Object.entries(zh.translations).filter(([k]) => kept.has(k)))
      writeFileSync(zhPath, `${JSON.stringify({ ...zh, translations }, null, 2)}\n`)
    }
    state.data.tail = { from: plan.from + 1, lines: plan.lines }
    return { status: "done" }
  },

  async retime() {
    state.data.retime = null
    state.data.appleWords = null
    if (!existsSync(join(dir, "index.words.json")))
      return { status: "done", notes: ["no word times, so retime did not run"] }
    const notes: string[] = []
    const a = await run("node", ["scripts/apple-words.ts", slug, "--json"], join(runDir, "apple-words.log"))
    if (a.code === 0) state.data.appleWords = lastJsonLine(a.stdout)
    else notes.push(`Apple's word times not used: ${tail(a.out, 2)}`)
    const r = await run("node", ["scripts/retime.ts", slug], join(runDir, "retime.log"))
    if (r.code !== 0) return { status: "failed", notes: [...notes, tail(r.out)] }
    state.data.retime = retimeSignals(r.out)
    state.data.heardStretches = []
    const audio = join(dir, "index.mp3")
    for (const move of existsSync(audio) ? lateStarts(state.data.retime.large) : []) {
      const window: Span = [timestampToSeconds(move.from), timestampToSeconds(move.to)]
      try {
        const stretch = heardStretch(move.line, hearWindow(audio, hearingWindow(...window)), ...window)
        if (stretch) state.data.heardStretches!.push(stretch)
      } catch (e) {
        notes.push(`the stretch before line ${move.line} could not be heard: ${(e as Error).message}`)
      }
    }
    return notes.length ? { status: "partial", notes } : { status: "done" }
  },

  async translate() {
    if (!HAS_TRANSLATION) return { status: "done" }
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = await run("node", ["scripts/translate.ts", slug], join(runDir, `translate-${attempt}.log`))
      if (r.code === 0) {
        state.data.translateTokens = r.out
          .split("\n")
          .filter(l => /tokens in .* out/.test(l))
          .at(-1)
          ?.trim()
        return { status: "done" }
      }
      if (attempt === 2) return { status: "failed", notes: [tail(r.out)] }
    }
  },

  async test() {
    const r = await run("pnpm", ["test"], join(runDir, "test.log"))
    state.data.testedAt = now()
    return r.code === 0 ? { status: "done" } : { status: "failed", notes: [tail(r.out, 20)] }
  },

  async spotcheck() {
    const r = await run(
      "node",
      ["scripts/spot-check.ts", slug, "--json", "--no-silence"],
      join(runDir, "spotcheck.log"),
    )
    if (r.code !== 0) return { status: "failed", notes: [tail(r.out)] }
    const read = reviewPicks(JSON.parse(r.stdout), { seamsContinuous: !state.data.seams?.length })
    state.data.read = read
    if (read.length) state.judgments.push(`read ${read.length} translation / fragment / seam lines`)
    return { status: "done" }
  },

  async commit() {
    state.judgments.push(...unsettled(mismatches(), [...(state.resolved ?? []), ...state.judgments]))
    const blockers = [
      ...commitBlockers(state),
      ...uncaptionedSpeech(readCsv(join(dir, "index.csv")), state.data.heardStretches),
    ]
    if (blockers.length) return { status: "blocked", notes: blockers }
    const head = await run("git", ["show", `HEAD:${OUT_ROOT}/index.json`], join(runDir, "head-index.log"))
    if (head.code !== 0) return { status: "failed", notes: [tail(head.out)] }
    const stray = strayEntries(JSON.parse(head.stdout), readJson(join(OUT_ROOT, "index.json")), slug)
    if (stray.length)
      return {
        status: "blocked",
        notes: [
          `index.json lists episodes that were never committed: ${stray.join(", ")}. Their rows would ship with this commit while their files are not in git`,
        ],
      }
    if (state.resumedAt && (!state.data.testedAt || state.data.testedAt < state.resumedAt)) {
      const t = await STEP.test()
      if (t.status !== "done") return { status: "failed", notes: t.notes }
    }
    const meta = readJson(join(dir, "index.json"))
    const entry = readJson(join(OUT_ROOT, "index.json")).find(e => e.slug === slug)
    const paths = [dir, join(OUT_ROOT, "index.json")]
    const art = entry?.channelImageURL ? join("public", entry.channelImageURL) : null
    if (art && existsSync(art)) {
      const tracked = await run("git", ["ls-files", "--error-unmatch", art], join(runDir, "commit.log"))
      if (tracked.code !== 0) paths.push(art)
    }
    const add = await run("git", ["add", "--", ...paths], join(runDir, "commit.log"))
    if (add.code !== 0) return { status: "failed", notes: [tail(add.out)] }
    const r = await run(
      "git",
      ["commit", "-m", `feat(content): add ${meta.name}`, "--", ...paths],
      join(runDir, "commit.log"),
    )
    if (r.code !== 0) return { status: "failed", notes: [`the commit failed: ${tail(r.out, 4)}`] }
    const hash = await run("git", ["rev-parse", "--short", "HEAD"], join(runDir, "commit-hash.log"))
    state.data.commit = hash.out.trim()
    await run("node", ["scripts/build-caption-index.ts"], join(runDir, "search.log"))
    return { status: "done" }
  },
}

async function cutSponsorReads() {
  const sponsorsPath = join(runDir, SPONSORS_FILE)
  const sponsors = existsSync(sponsorsPath) ? readJson(sponsorsPath) : null
  if (!sponsorsToCut(state, sponsors).length) return []
  const cut = await run(
    "node",
    ["scripts/retrim.ts", slug, "--sponsors", sponsorsPath, "--no-upload"],
    join(runDir, "sponsor-cut.log"),
  )
  state.data.sponsorCut = cut.code === 0
  state.data.sponsorCutError = cut.code === 0 ? null : tail(cut.out, 2)
  save()
  return cut.code === 0 ? [] : [`cutting the sponsor reads failed, none were cut: ${state.data.sponsorCutError}`]
}

async function trimEdges() {
  const dry = await run("node", ["scripts/align.ts", slug, "--no-snap", "--dry-run"], join(runDir, "trim-dry.log"))
  if (dry.code !== 0) return { status: "failed", notes: [tail(dry.out)] }
  const plan = trimPlan(dry.out)
  const heldBack = dry.out
    .split("\n")
    .filter(l => /held back/.test(l))
    .map(l => l.trim())
  state.data.trim = { ...plan, trimmed: false, heldBack }
  if (plan.head + plan.tail < EDGE_TRIM_MIN_SECONDS) return { status: "done" }
  const r = await run("node", ["scripts/align.ts", slug, "--no-snap"], join(runDir, "trim.log"))
  if (r.code !== 0) return { status: "failed", notes: [tail(r.out)] }
  state.data.trim.trimmed = true
  return { status: "done" }
}

function mismatches() {
  return mismatchJudgments(
    readCsv(join(dir, "index.csv")).map(r => r.text),
    recognitionSources(),
  )
}

function secondWhisper() {
  const cachePath = join(dir, CACHE_FILE)
  return existsSync(cachePath) ? readJson(cachePath).whisper?.transcription : null
}

function recognitionSources() {
  const sources: RecognitionSource[] = []
  const applePath = join(dir, TRANSCRIPT_FILE)
  if (existsSync(applePath)) {
    const sponsorsPath = join(runDir, SPONSORS_FILE)
    const skips =
      state.data.sponsorCut && existsSync(sponsorsPath)
        ? readJson(sponsorsPath)
            .segments.map(s => s.cut && s.appleSkip)
            .filter(Boolean)
        : []
    sources.push({
      label: "Apple",
      lines: appleSentencesOutside(parseTtml(readFileSync(applePath, "utf-8")).sentences, skips),
    })
  }
  const transcription = secondWhisper()
  if (transcription)
    sources.push({
      label: "whisper's second pass",
      lines: transcription.map(s => ({ start: s.offsets.from / 1000, text: s.text })),
    })
  return sources
}

async function runStep(name: string) {
  const startedAt = now()
  progress(name)
  let result
  try {
    result = await STEP[name]()
  } catch (e) {
    result = { status: "failed", notes: [(e as Error).message] }
  }
  return { name, step: { startedAt, endedAt: now(), notes: [], judgments: [], ...result } }
}

while (true) {
  const name = nextStep(state)
  if (!name) break
  const allowed = (s: string) => !stopAfter || STEPS.indexOf(s) <= STEPS.indexOf(stopAfter)
  if (!allowed(name)) break
  const batch = CONCURRENT.has(name) ? [...CONCURRENT].filter(s => !state.steps[s] && allowed(s)) : [name]
  const results = await Promise.all(batch.map(runStep))
  let blocked = false
  for (const { name: n, step } of results) {
    if (step.status === "blocked") {
      blocked = true
      state.data.commitBlockers = step.notes
      continue
    }
    state.steps[n] = step
    if (step.status === "partial") state.steps[n].status = "done"
  }
  save()
  if (blocked) break
}

const stopReasons = () =>
  state.data.commitBlockers ??
  (state.steps.ingest?.status === "needs-judgment" ? state.steps.ingest.judgments!.map(j => j.split(": ")[0]) : null)

function sponsorsFacts(meta) {
  const path = join(runDir, SPONSORS_FILE)
  return {
    sponsors: existsSync(path) ? readJson(path) : null,
    error: state.data.sponsorsError ?? null,
    cut: Boolean(state.data.sponsorCut),
    cutError: state.data.sponsorCutError ?? null,
    adCuts: meta.adCuts ?? [],
  }
}

function sponsorTokens() {
  const path = join(runDir, SPONSORS_FILE)
  return existsSync(path) ? readJson(path).tokens : null
}

function nightFacts() {
  const meta = readJson(join(dir, "index.json"))
  const entry = readJson(join(OUT_ROOT, "index.json")).find(e => e.slug === slug) ?? {}
  const shows = existsSync(".claude/routine/shows.json") ? readJson(".claude/routine/shows.json") : []
  const showId = (() => {
    try {
      return Number(parseAppleUrl(meta.url).showId)
    } catch {
      return null
    }
  })()
  const lines = readCsv(join(dir, "index.csv"))
  const applePath = join(dir, TRANSCRIPT_FILE)
  const wordsPath = join(dir, "index.words.json")
  const wordsFile = existsSync(wordsPath) ? readJson(wordsPath) : null
  const fromApple = appleByRow(lines, wordsFile)
  const perRow = offsetsByRow(lines, wordsFile)
  const captionsPath = join(runDir, "captions.json")
  const captions = existsSync(captionsPath) ? readJson(captionsPath).episodes[0] : null
  const [m, d, y] = (entry.date ?? "").split("/")
  const sponsors = state.steps.sponsors ? sponsorFacts(sponsorsFacts(meta)) : null
  const apple = existsSync(applePath)
    ? appleOff(
        lines,
        appleOnOurClock(parseTtml(readFileSync(applePath, "utf-8")), meta, { rows: lines, perRow }).words,
        { skip: fromApple },
      )
    : null
  return {
    date: state.date,
    show: entry.publisher ?? "",
    core: Boolean(shows.find(s => s.id === showId)?.core),
    title: meta.name,
    released: y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : null,
    url: meta.url,
    slug,
    durationSeconds: meta.durationSeconds,
    lines: lines.length,
    dai: state.data.dai ?? Boolean(meta.adCuts?.length),
    sponsors,
    adsNotCut: state.data.adsNotCut ?? [],
    adVerdict: placeLeftAds(state.data.adVerdict ?? null, lines, meta.adCuts ?? [], sponsors?.segments ?? []),
    decode: state.data.runaway
      ? { failed: true, ...state.data.runaway }
      : state.data.redecoded
        ? {
            failed: false,
            restarts: state.data.redecoded,
            app: appPosition(state.data.redecoded[0].onset, meta.adCuts ?? [], lines),
            lengths: sentenceLengthPer10Min(lines),
          }
        : null,
    seams: state.data.seams ?? [],
    unalignedSeams: state.data.unalignedSeams ?? [],
    trim: state.data.trim ?? { head: 0, tail: 0, trimmed: false, heldBack: [] },
    unheardTail: state.data.tail ?? null,
    retime: state.data.retime ?? null,
    apple: apple && { ...apple, sameDelivery: sameDelivery(apple) },
    words: {
      timed: perRow.filter(Boolean).length,
      apple: fromApple.filter(Boolean).length,
      appleProblem: state.data.appleWords?.problem ?? null,
      appleReopened: state.data.appleWords?.reopened ?? 0,
      applePartial: state.data.appleWords?.partial ?? 0,
      appleClosed: state.data.appleWords?.closed ?? 0,
      appleSplit: state.data.appleWords?.split ?? 0,
      total: lines.length,
    },
    tests:
      state.steps.test?.status === "done"
        ? "pnpm test passed"
        : `not passed: ${(state.steps.test?.notes ?? ["not run yet"]).join(" ")}`,
    captions: {
      applied: state.data.retext?.applied ?? 0,
      auto: captions?.stats.auto ?? 0,
      ask: captions?.stats.ask ?? 0,
      dropped: state.data.dropped?.applied ? state.data.dropped.found.length : 0,
      report: captionsReportPath,
    },
    commit: state.data.commit ?? null,
    commitBlockers: state.data.commit
      ? (state.data.commitBlockers ?? [])
      : (stopReasons() ?? ["the run did not reach the commit"]),
    tokens: [
      state.data.translateTokens ? `translation: ${state.data.translateTokens}` : null,
      captions?.tokens ? `caption check: ${formatTokens(captions.tokens)}` : null,
      sponsorTokens() ? `sponsor reads: ${formatTokens(sponsorTokens())}` : null,
    ].filter(Boolean),
  }
}

if (existsSync(join(dir, "index.json")) && existsSync(join(dir, "index.csv"))) {
  if (state.steps.retext?.status === "done" && existsSync(join(runDir, "captions.json")))
    writeFileSync(
      captionsReportPath,
      renderCaptionsReport({
        episode: readJson(join(runDir, "captions.json")).episodes[0],
        retext: state.data.retext,
        date: state.date,
        fill: Boolean(state.data.fill),
        dropped: state.data.dropped ?? null,
      }),
    )
  writeFileSync(reportPath, renderNightReport(nightFacts()))
}

const pending = Object.entries(state.steps)
  .filter(([, s]) => s.status === "needs-judgment" || s.status === "failed")
  .map(([n, s]) => ({ step: n, status: s.status, judgments: s.judgments ?? [], notes: s.notes ?? [] }))

function readFileText() {
  if (!existsSync(join(dir, "index.csv"))) return null
  const rows = readCsv(join(dir, "index.csv"))
  const translations = existsSync(join(dir, TRANSLATION_FILE)) ? readJson(join(dir, TRANSLATION_FILE)).translations : {}
  const missed =
    state.data.commit || !state.data.commitBlockers?.length
      ? []
      : (state.data.heardStretches ?? []).filter(s => uncaptionedSpeech(rows, [s]).length)
  const picks = state.data.read ?? []
  const applePath = join(dir, TRANSCRIPT_FILE)
  const meta = readJson(join(dir, "index.json"))
  const appleTtml =
    (missed.length || picks.length) && existsSync(applePath) ? parseTtml(readFileSync(applePath, "utf-8")) : null
  const wordsPath = join(dir, "index.words.json")
  const perRow = offsetsByRow(rows, existsSync(wordsPath) ? readJson(wordsPath) : null)
  const apple = appleTtml ? appleOnOurClock(appleTtml, meta, { rows, perRow }) : null
  const parts = [
    readContext(rows, translations, picks, picks.length ? heardSources(apple) : []),
    missedContext(rows, translations, apple?.words ?? null, missed),
  ]
  return parts.filter(Boolean).join("\n") || null
}

function heardSources(apple: ReturnType<typeof appleOnOurClock> | null): HeardSource[] {
  const problem = apple ? apple.problem : "no Apple transcript"
  const transcription = secondWhisper()
  return [
    { label: "Apple", words: problem ? null : apple!.words, none: problem ?? "" },
    {
      label: "whisper's second pass",
      words: transcription ? wordsFromTranscription(transcription) : null,
      none: "no such transcript",
    },
  ]
}

const readMd = readFileText()
if (readMd) writeFileSync(readPath, readMd)

const summary = {
  slug,
  status: state.data.commit ? "committed" : pending.length ? pending[0].status : "waiting",
  stoppedAt: pending,
  waitingOn: state.judgments,
  commitBlockers: state.data.commit ? [] : (stopReasons() ?? []),
  read: (state.data.read ?? []).map(p => ({
    line: p.index + 1,
    start: p.start,
    text: p.text,
    zh: p.zh,
    reasons: p.reasons,
  })),
  readFile: readMd ? readPath : null,
  notes: Object.entries(state.steps).flatMap(([n, s]) => (s.notes ?? []).map(note => `${n}: ${note}`)),
  report: reportPath,
  captionsReport: existsSync(captionsReportPath) ? captionsReportPath : null,
  commit: state.data.commit ?? null,
  resume: `node scripts/add-episode.ts ${slug}`,
}
writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify(summary, null, 2))
process.exit(summary.status === "failed" ? 1 : 0)
