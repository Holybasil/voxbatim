#!/usr/bin/env node

/**
 * Check our own copy of an episode for ads, when ingest suspected DAI and cut nothing.
 *
 * Usage:
 *   node scripts/ad-check.ts <slug> [--captions source] [--audio <path>]
 *   node scripts/ad-check.ts <slug> --propose <first-last>[,<first-last>] [--mixed <line> …] [--captions source] [--audio <path>]
 *   node scripts/ad-check.ts <slug> --propose <first[:Word]-last>[,…] --shipped [--mixed <line> …]
 *   node scripts/ad-check.ts <slug> --verdict none [--not-ad <line> …] [--apple-ok <n> …]
 *   node scripts/ad-check.ts <slug> --verdict cut
 *   node scripts/ad-check.ts <slug> --verdict left
 *
 * - No flag: every ad phrase and web address in the captions (line, time, text), the silence before
 *   the first line and after the last, and each ad in Apple's transcript with the sentences either
 *   side of it and the two of our lines it sits between.
 * - --propose: takes those lines as the ads and our other lines as the episode's text, places each cut
 *   on a pause in the audio (whisper-cli and ffmpeg on a window around each seam), and prints the text
 *   each cut removes and whether it clears the bar: both edges on a pause, no removed line holding
 *   episode words (--mixed, or Apple's episode text going on with it), and `retrim.ts --cut` removing
 *   exactly those lines. Cleared: the retrim.ts command. With one or two seams failed, one command per
 *   of two combinations of cutting or keeping the line at each: the one keeping most (recommended) and
 *   the one cutting most; with three or more, or fewer than two that pass, no safe cut. Writes routine/runs/<slug>/ad-proposal.json.
 * - --propose … --shipped is for an episode already shipped, cut before or not: it reads index.csv and
 *   index.mp3 as they are now, judges each cut by what `retrim.ts --sponsors` would do with it (the
 *   lines either side kept as they read, the lines between removed whole), and writes
 *   routine/runs/<slug>/ad-sponsors.json (ad-sponsors-<n>.json per combination when it offers two)
 *   for `retrim.ts --sponsors`. A range may start at a word inside its first line, `545:This-551`;
 *   that line is cut at the word's time in index.words.json and keeps the words before it.
 * - --captions source reads index.source.vtt instead of index.csv, and --audio another file than
 *   index.mp3, to measure shipped episodes; with either, --propose writes nothing.
 * - --verdict scans again and writes routine/runs/<slug>/ad-check.json, with index.mp3's duration and
 *   md5, for add-episode.ts to read on resume. none refuses when an edge is silent for more than 30 s
 *   an ad phrase is not named with --not-ad, or an Apple ad not adjacent or not located in our
 *   copy is not named with --apple-ok (its number in the scan); cut refuses unless retrim.ts --cut removed exactly the
 *   lines --propose gave; cut and left need the ad-proposal.json of this audio.
 *
 * Exits non-zero, writing nothing, when a file it needs is missing or unreadable, or a verdict is refused.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import {
  AD_CHECK_FILE,
  AD_PROPOSAL_FILE,
  AD_SPONSORS_FILE,
  type AppleAd,
  CAN_CUT,
  EDGE_SILENCE_MAX_SECONDS,
  NO_SAFE_CUT,
  type Proposal,
  type Range,
  TWO_CUTS,
  appleAds,
  audioFingerprint,
  chosenPlan,
  cutProblems,
  declaredFromIngestLog,
  edgeGaps,
  judgeProposal,
  md5Of,
  mixedByApple,
  parseAdCheckArgs,
  parseRanges,
  placeSeams,
  proposalPlan,
  scanLines,
  shippedJoins,
  shippedSimulator,
  splitAtWords,
  unplacedAppleAds,
  verdictProblems,
} from "./lib/ad-check.ts"
import { adFlagsFromCuts, cutSentences, totalCutSeconds } from "./lib/ad-cuts.ts"
import { MODEL_PATH, PAUSE_LEVELS, measureWindow } from "./lib/ad-seams.ts"
import { TRANSCRIPT_FILE, parseTtml } from "./lib/apple-transcript.ts"
import { usageOf } from "./lib/cli-args.ts"
import { readCsv } from "./lib/csv.ts"
import { clock } from "./lib/episode-report.ts"
import { LOCAL_BACKUP } from "./lib/r2.ts"
import type { Span } from "./lib/silence.ts"
import { ffprobeDuration } from "./lib/trim-audio.ts"
import { type Cue, parseVtt, timestampToSeconds, vttToSentences } from "./lib/vtt-to-sentences.ts"

const OUT_ROOT = "public/podcast-folder"
const RUNS = "routine/runs"

const log = (...a: unknown[]) => console.log(...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

let args: ReturnType<typeof parseAdCheckArgs>
try {
  args = parseAdCheckArgs(process.argv.slice(2))
} catch (e) {
  console.error(`✗ ${(e as Error).message}\n\n${usageOf(readFileSync(new URL(import.meta.url), "utf-8"))}`)
  process.exit(2)
}

const { slug } = args
const dir = join(OUT_ROOT, slug)
const runDir = join(RUNS, slug)
const mp3Path = join(dir, "index.mp3")
const audioPath = args.audio ?? mp3Path
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf-8"))
const need = (p: string) => existsSync(p) || die(`Missing ${p}`)
const fingerprint = (p: string) => attempt(`Could not fingerprint ${p}`, () => audioFingerprint(p))
const attempt = <T>(what: string, f: () => T) => {
  try {
    return f()
  } catch (e) {
    return die(`${what}: ${(e as Error).message}`)
  }
}

need(join(dir, "index.json"))
const meta = readJson(join(dir, "index.json"))
const sourcePath = join(dir, "index.source.vtt")

const lines: Cue[] = attempt("Could not read the captions", () =>
  args.captions === "source"
    ? (need(sourcePath),
      vttToSentences(readFileSync(sourcePath, "utf-8")).map(s => ({
        start: timestampToSeconds(s.startTime),
        end: timestampToSeconds(s.endTime),
        text: s.text,
      })))
    : (need(join(dir, "index.csv")),
      readCsv(join(dir, "index.csv")).map(r => ({
        start: timestampToSeconds(r.startTime),
        end: timestampToSeconds(r.endTime),
        text: r.text,
      }))),
)
if (!lines.length) die("The captions have no lines")

const needsAudio = Boolean(args.propose || args.verdict || args.audio)
if (needsAudio) need(audioPath)
const trimmedAway = args.captions === "source" && !args.audio && Boolean(meta.adCuts?.length)
const duration =
  existsSync(audioPath) && !trimmedAway
    ? attempt(`ffprobe could not measure ${audioPath}`, () => ffprobeDuration(audioPath))
    : args.captions === "source"
      ? (meta.sourceDurationSeconds ?? meta.durationSeconds)
      : meta.durationSeconds
if (typeof duration !== "number") die(`No duration for ${slug}: ${audioPath} is missing and index.json has none`)

const applePath = join(dir, TRANSCRIPT_FILE)
const apple = existsSync(applePath)
  ? attempt(`Could not read ${applePath}`, () => parseTtml(readFileSync(applePath, "utf-8")))
  : null
const ingestLog = join(runDir, "ingest.log")
const declared = existsSync(ingestLog)
  ? (declaredFromIngestLog(readFileSync(ingestLog, "utf-8"))?.declared ?? null)
  : null

function scan() {
  const hits = scanLines(lines)
  const edges = edgeGaps(lines, duration)
  const ads = apple ? appleAds(apple.sentences, lines) : null
  return { hits, edges, ads }
}

function printScan({ hits, edges, ads }: ReturnType<typeof scan>) {
  const delta = declared === null ? null : duration - declared
  log(`▸ ${slug}`)
  log(
    `Duration: ${declared === null ? "the show declares none (not in ingest.log)" : `the show declares ${declared}s`}, ` +
      `ours is ${duration.toFixed(2)}s${existsSync(audioPath) && !trimmedAway ? "" : " (from index.json)"}` +
      (delta === null ? "" : ` (${Math.abs(delta).toFixed(1)}s ${delta < 0 ? "shorter" : "longer"})`) +
      (apple?.duration ? `; Apple's is ${apple.duration}s` : ""),
  )
  log(`Captions: ${args.captions === "source" ? "index.source.vtt" : "index.csv"}, ${lines.length} lines`)
  const strong = hits.filter(h => h.phrases.length)
  log(`Ad phrases: ${strong.length} lines; web addresses: ${hits.filter(h => h.urls.length).length} lines`)
  for (const h of hits)
    log(
      `  line ${h.line} ${clock(h.start)}` +
        (h.phrases.length ? `  phrases: ${h.phrases.join(", ")}` : "") +
        (h.urls.length ? `  addresses: ${h.urls.join(", ")}` : "") +
        `  «${h.text}»`,
    )
  log(
    `Edges: ${edges.head}s before the first line, ${edges.tail}s after the last (more than ${EDGE_SILENCE_MAX_SECONDS}s at either is unsure)`,
  )
  if (!ads) {
    log("Apple's transcript: none, not compared with Apple")
    return
  }
  log(`Apple's transcript: ${ads.length} ads by ad phrase or web address`)
  for (const [i, ad] of ads.entries()) {
    log(`  [${i + 1}] Apple ${clock(ad.start)}–${clock(ad.end)}: ${ad.hits.join(", ")}`)
    for (const s of ad.sentences) log(`    «${s}»`)
    if (ad.inOurs !== null) {
      log(`    ours has it too: line ${ad.inOurs}`)
      continue
    }
    const side = (s: AppleAd["before"], name: "before" | "after") =>
      !s
        ? `${name}: Apple's ${name === "before" ? "start" : "end"}`
        : `${name}: «${s.text}» → ${s.line === null ? "not located in ours" : `our line ${s.line}`}`
    log(`    ${side(ad.before, "before")}`)
    log(`    ${side(ad.after, "after")}`)
    log(
      `    ${ad.adjacent === null ? "not located, unsure" : ad.adjacent ? "adjacent in ours" : `not adjacent in ours: other lines between ${ad.before?.line ?? "the start"} and ${ad.after?.line ?? "the end"}`}`,
    )
  }
}

function sourceCues() {
  need(sourcePath)
  return attempt(`Could not read ${sourcePath}`, () => parseVtt(readFileSync(sourcePath, "utf-8")))
}

function logRanges(
  lines: readonly Cue[],
  ranges: readonly Range[],
  cuts: readonly (Span | undefined)[],
  seams: ReturnType<typeof placeSeams>["seams"],
  name: (i: number) => string,
) {
  ranges.forEach((r, k) => {
    const cut = cuts[k]
    log(`\n${name(r.first)} – ${name(r.last)} (${clock(lines[r.first].start)}–${clock(lines[r.last].end)})`)
    if (cut) log(`  cut ${cut[0].toFixed(3)}–${cut[1].toFixed(3)}s (${(cut[1] - cut[0]).toFixed(1)}s)`)
    for (const s of seams.filter(x => x.cut === k))
      log(
        s.at === null
          ? `  ${s.edge} seam found no pause, left on the caption boundary at ${s.boundary.toFixed(2)}s: ${s.reason}`
          : `  ${s.edge} seam ${s.boundary.toFixed(2)} → ${s.at.toFixed(2)}s, in the pause at ${s.silence[0].toFixed(2)}–${s.silence[1].toFixed(2)}s (${s.level}), between «${s.between[0]}» and «${s.between[1]}»`,
      )
    log("  Captions it removes:")
    for (let i = r.first; i <= r.last; i++) log(`    ${name(i)} ${clock(lines[i].start)} «${lines[i].text}»`)
  })
}

const retrimCuts = (cuts: readonly Span[]) => cuts.map(([s, e]) => `--cut ${s.toFixed(3)}-${e.toFixed(3)}`).join(" ")

function proposeShipped() {
  if (!existsSync(MODEL_PATH)) die(`Missing the whisper model ${MODEL_PATH}`)
  const rows = readCsv(join(dir, "index.csv"))
  const wordsPath = join(dir, "index.words.json")
  const words = existsSync(wordsPath) ? readJson(wordsPath) : null
  const split = attempt("Bad --propose", () => splitAtWords(lines, parseRanges(args.propose!, lines.length), words))
  const { ranges } = split
  const name = (j: number) => {
    const o = split.origin[j]
    return `line ${o.line + 1}${o.part === "before" ? " (first part)" : o.part === "after" ? " (second part)" : ""}`
  }
  const isEdge = (j: number) => ranges.some(r => r.first === j || r.last === j)
  const mixed = new Set(
    args.mixed.map(m => {
      const j = split.origin.findIndex((o, j) => o.line === m - 1 && isEdge(j))
      if (j === -1) die(`--mixed ${m} is not the first or last line of a range`)
      return j
    }),
  )
  const appleMixed = new Set(apple ? mixedByApple(split.lines, ranges, apple.sentences) : [])
  const simulate = shippedSimulator(rows, split)

  const plan = proposalPlan(split.lines, ranges, duration)
  const placed = placeSeams(plan, window => measureWindow(audioPath, window, { levels: PAUSE_LEVELS }))
  const judged = judgeProposal({
    lines: split.lines,
    cues: [],
    ranges,
    placed,
    mixed,
    appleMixed,
    duration,
    simulate,
    tool: "retrim.ts --sponsors",
    name,
  })

  log(
    `▸ ${slug} (shipped, on index.csv as it is now): ${ranges.map(r => `${name(r.first)} – ${name(r.last)}`).join(", ")} as the ads`,
  )
  logRanges(split.lines, ranges, judged.cuts, placed.seams, name)

  const plans =
    judged.verdict === CAN_CUT
      ? [{ cuts: judged.cuts, keeps: [] as number[], label: "" }]
      : judged.plans.map((p, i) => ({
          ...p,
          label: `Cut ${i + 1}${p.recommended ? " (recommended: leaves ad words in rather than cut episode words)" : ""}`,
        }))
  log(`\nBar: ${judged.verdict === CAN_CUT ? CAN_CUT : "not cleared"}`)
  if (judged.verdict !== CAN_CUT) for (const r of judged.reasons) log(`  ${r}`)
  mkdirSync(runDir, { recursive: true })
  for (const f of readdirSync(runDir)) if (/^ad-sponsors(-\d+)?\.json$/.test(f)) rmSync(join(runDir, f))
  const audio = fingerprint(mp3Path)
  plans.forEach((p, i) => {
    const file = join(
      runDir,
      plans.length === 1 ? AD_SPONSORS_FILE : AD_SPONSORS_FILE.replace(".json", `-${i + 1}.json`),
    )
    const joins = shippedJoins(split, p.cuts, p.keeps)
    const segments = joins.map((join, k) => ({
      lines: [name(ranges[k].first), name(ranges[k].last)],
      cut: join.cut,
      join,
    }))
    writeFileSync(
      file,
      `${JSON.stringify({ slug, writtenBy: "ad-check.ts --propose --shipped", audio, segments }, null, 2)}\n`,
    )
    if (p.label) log(`\n  ${p.label}`)
    log(`  node scripts/retrim.ts ${slug} --sponsors ${file} --dry-run`)
  })
  if (judged.verdict !== CAN_CUT) log(`\n${judged.verdict === TWO_CUTS ? TWO_CUTS : NO_SAFE_CUT}`)
}

function propose() {
  if (args.shipped) return proposeShipped()
  const overridden = args.captions !== "csv" || Boolean(args.audio)
  if (meta.adCuts?.length && !args.audio)
    die(
      `${slug} is already cut (adCuts), so index.mp3 is not the delivered audio. --propose is for an episode nothing was cut from; to measure a shipped one, pass --captions source --audio <the audio before the cut>`,
    )
  if (args.captions === "csv" && meta.adCuts?.length)
    die("index.csv is on the trimmed timeline; use --captions source with --audio")
  if (!existsSync(MODEL_PATH)) die(`Missing the whisper model ${MODEL_PATH}`)
  const ranges = attempt("Bad --propose", () => parseRanges(args.propose!, lines.length))
  const edgeLines = new Set(ranges.flatMap(r => [r.first + 1, r.last + 1]))
  for (const m of args.mixed) if (!edgeLines.has(m)) die(`--mixed ${m} is not the first or last line of a range`)
  const mixed = new Set(args.mixed.map(m => m - 1))
  const appleMixed = new Set(apple ? mixedByApple(lines, ranges, apple.sentences) : [])
  const cues = sourceCues()

  const plan = proposalPlan(lines, ranges, duration)
  const placed = placeSeams(plan, window => measureWindow(audioPath, window, { levels: PAUSE_LEVELS }))
  const judged = judgeProposal({ lines, cues, ranges, placed, mixed, appleMixed, duration })

  log(`▸ ${slug}: ${ranges.map(r => `lines ${r.first + 1}–${r.last + 1}`).join(", ")} as the ads`)
  logRanges(lines, ranges, judged.cuts, placed.seams, i => `line ${i + 1}`)

  log("")
  if (judged.verdict === CAN_CUT) {
    log(`Bar: ${CAN_CUT}`)
    log(`  node scripts/retrim.ts ${slug} ${retrimCuts(judged.cuts)}`)
  } else {
    log("Bar: not cleared")
    for (const r of judged.reasons) log(`  ${r}`)
    for (const [i, p] of judged.plans.entries()) {
      log(`\n  Cut ${i + 1}${p.recommended ? " (recommended: leaves ad words in rather than cut episode words)" : ""}`)
      for (const c of p.choices) {
        const r = ranges[c.range]
        const line = c.keeps ?? c.removes!
        log(
          `    lines ${r.first + 1}–${r.last + 1}, ${c.edge}: ${c.label}, ${c.keeps === null ? "removes" : "keeps"} «${lines[line].text}»`,
        )
      }
      log(`    node scripts/retrim.ts ${slug} ${retrimCuts(p.cuts)}`)
    }
    log(`\n${judged.verdict === TWO_CUTS ? TWO_CUTS : NO_SAFE_CUT}`)
  }

  if (overridden) {
    log("\nAnother caption or audio source, so ad-proposal.json was not written")
    return
  }
  mkdirSync(runDir, { recursive: true })
  const proposal = {
    slug,
    createdAt: new Date().toISOString(),
    audio: fingerprint(mp3Path),
    lines,
    ranges,
    mixed: [...mixed],
    appleMixed: [...appleMixed],
    cuts: judged.cuts,
    verdict: judged.verdict,
    reasons: judged.reasons,
    plans: judged.plans,
  }
  writeFileSync(join(runDir, AD_PROPOSAL_FILE), `${JSON.stringify(proposal, null, 2)}\n`)
  log(`\nWrote ${join(runDir, AD_PROPOSAL_FILE)}`)
}

function readProposal(): Proposal & { audio: ReturnType<typeof audioFingerprint>; reasons: string[] } {
  const path = join(runDir, AD_PROPOSAL_FILE)
  if (!existsSync(path)) die(`Missing ${path}: run --propose first`)
  return readJson(path)
}

const segmentOf = (lines: readonly Cue[], first: number, last: number) => ({
  lines: [first + 1, last + 1],
  start: lines[first].start,
  end: lines[last].end,
  texts: lines.slice(first, last + 1).map(l => l.text),
})

function verdict() {
  const base = { slug, verdict: args.verdict, writtenAt: new Date().toISOString(), declared }
  let record: Record<string, unknown>
  if (args.verdict === "none") {
    const found = scan()
    const problems = verdictProblems({
      edges: found.edges,
      hits: found.hits,
      notAd: args.notAd,
      appleAds: found.ads,
      appleOk: args.appleOk,
    })
    if (problems.length) die(`Not writing none:\n  ${problems.join("\n  ")}`)
    if (meta.adCuts?.length) die(`${slug} already has adCuts; none is for an episode nothing was cut from`)
    const ads = found.ads
    record = {
      ...base,
      audio: fingerprint(mp3Path),
      delivered: Number(duration.toFixed(2)),
      phrases: found.hits.filter(h => h.phrases.length).length,
      urls: found.hits.filter(h => h.urls.length).length,
      notAd: found.hits
        .filter(h => args.notAd.includes(h.line))
        .map(h => ({ line: h.line, text: h.text, phrases: h.phrases, urls: h.urls })),
      edges: found.edges,
      apple: ads && {
        ads: ads.length,
        adjacent: ads.filter(a => a.adjacent).length,
        inOurs: ads.filter(a => a.inOurs !== null).length,
        ok: unplacedAppleAds(ads).map(({ n, ad }) => ({ n, ...ad })),
      },
      segments: [],
    }
  } else if (args.verdict === "cut") {
    const proposal = readProposal()
    const backup = join(dir, LOCAL_BACKUP)
    need(backup)
    if (md5Of(backup) !== proposal.audio.md5)
      die(`${backup} is not the audio ad-proposal.json was made on; run --propose again on the uncut audio`)
    const adCuts: Span[] = meta.adCuts ?? []
    if (!adCuts.length) die(`${slug} has no adCuts: run the retrim.ts --cut that --propose printed first`)
    const expected = proposal.audio.duration - totalCutSeconds(adCuts)
    if (Math.abs(duration - expected) > 1)
      die(`index.mp3 is ${duration.toFixed(2)} s, not the ${expected.toFixed(2)} s the cuts leave`)
    const cues = sourceCues()
    const sorted = [...adCuts].sort((a, b) => a[0] - b[0])
    const { warnings } = cutSentences(cues, adFlagsFromCuts(cues, sorted), sorted)
    const problems = cutProblems({ proposal, adCuts, texts: lines.map(l => l.text), warnings })
    if (problems.length) die(`Not writing cut:\n  ${problems.join("\n  ")}`)
    const kept = chosenPlan(proposal, adCuts)!.keeps
    record = {
      ...base,
      audio: fingerprint(mp3Path),
      delivered: Number(proposal.audio.duration.toFixed(2)),
      segments: proposal.ranges.map((r, k) => {
        const [s, e] = sorted[k]
        const first = kept.includes(r.first) ? r.first + 1 : r.first
        const last = kept.includes(r.last) ? r.last - 1 : r.last
        return { ...segmentOf(proposal.lines, first, last), cut: [s, e] }
      }),
    }
  } else {
    const proposal = readProposal()
    if (meta.adCuts?.length) die(`${slug} has adCuts; left is for ads left in the audio, uncut`)
    const audio = fingerprint(mp3Path)
    if (audio.md5 !== proposal.audio.md5)
      die("index.mp3 is not the audio ad-proposal.json was made on; run --propose again")
    const why =
      proposal.verdict === NO_SAFE_CUT
        ? `${NO_SAFE_CUT}: ${proposal.reasons.join("; ")}`
        : proposal.verdict === TWO_CUTS
          ? `did not clear the bar, and leaving it in was chosen: ${proposal.reasons.join("; ")}`
          : "cleared the bar, and leaving it in was chosen"
    record = {
      ...base,
      audio,
      delivered: Number(duration.toFixed(2)),
      segments: proposal.ranges.map(r => ({ ...segmentOf(proposal.lines, r.first, r.last), cut: null, reason: why })),
    }
  }
  mkdirSync(runDir, { recursive: true })
  writeFileSync(join(runDir, AD_CHECK_FILE), `${JSON.stringify(record, null, 2)}\n`)
  log(`✓ ${args.verdict}: wrote ${join(runDir, AD_CHECK_FILE)}`)
}

if (args.propose) propose()
else if (args.verdict) verdict()
else printScan(scan())
