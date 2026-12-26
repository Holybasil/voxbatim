#!/usr/bin/env node

/**
 * Find the host-read sponsor segments in an episode's captions and decide which to cut. Read-only:
 * writes only routine/runs/<slug>/sponsors.json, which `retrim.ts --sponsors` applies.
 *
 * Usage:
 *   node scripts/sponsors.ts <slug> [--json] [--out <file>] [--replan]
 *
 * - Claude reads index.csv beside Apple's transcript and names, for each segment, the episode
 *   sentence just before and just after it; the cut runs between them on Apple's word times, then
 *   each edge moves onto the pause whisper and silence detection find around it in index.mp3.
 * - Runs `claude -p` once (up to three attempts). --replan skips it and places the cuts again for
 *   the segments already in the output file, which must have been found on these same captions.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

import { shiftSeconds } from "./lib/ad-cuts.ts"
import { PAUSE_LEVELS, measureWindow } from "./lib/ad-seams.ts"
import { TRANSCRIPT_FILE, deliveryProblem, parseTtml } from "./lib/apple-transcript.ts"
import { NO_TOKENS, addTokens, exitUnlessClaude, formatTokens, runClaude } from "./lib/claude-cli.ts"
import { readCsv } from "./lib/csv.ts"
import {
  type MoveSeam,
  SPONSORS_FILE,
  SPONSOR_SCHEMA,
  SYSTEM_PROMPT,
  type SponsorSegment,
  buildSponsorPrompt,
  parseSponsorReply,
  placeSponsorSeam,
  planSponsorCuts,
  sentencesInRows,
} from "./lib/sponsor-segments.ts"
import { ffprobeDuration } from "./lib/trim-audio.ts"

const OUT_ROOT = "public/podcast-folder"
const MAX_ATTEMPTS = 3
const TIMEOUT_MS = 10 * 60_000
const SEAM_WINDOW = { before: 10, after: 6 }

const progress = (msg: string) => console.error(`▸ ${msg}`)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

const args = process.argv.slice(2)
const slug = args.find(a => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--out")
const json = args.includes("--json")
const replan = args.includes("--replan")
const outIndex = args.indexOf("--out")
if (!slug) die("Usage: node scripts/sponsors.ts <slug> [--json] [--out <file>] [--replan]")
const out = outIndex === -1 ? join("routine/runs", slug, SPONSORS_FILE) : args[outIndex + 1]
if (!out) die("--out needs a path")
if (!replan) exitUnlessClaude()

const dir = join(OUT_ROOT, slug)
const meta = JSON.parse(readFileSync(join(dir, "index.json"), "utf-8"))
const rows = readCsv(join(dir, "index.csv"))
const mp3 = join(dir, "index.mp3")
const duration = existsSync(mp3) ? ffprobeDuration(mp3) : meta.durationSeconds
const adCuts = meta.adCuts ?? []

const applePath = join(dir, TRANSCRIPT_FILE)
const apple = existsSync(applePath) ? parseTtml(readFileSync(applePath, "utf-8")) : null
const appleProblem = apple ? deliveryProblem(apple, meta, { rows }) : "no Apple transcript"
const sameDelivery = Boolean(apple) && !appleProblem
const appleForClaude = apple?.sentences
  .map(s => ({ ...s, start: sameDelivery ? shiftSeconds(s.start, adCuts) : s.start }))
  .filter((s): s is typeof s & { start: number } => s.start !== null)

progress(`${slug}: ${rows.length} lines · Apple ${apple ? (sameDelivery ? "same audio" : appleProblem) : "none"}`)

let tokens = NO_TOKENS
let model: string | null = null
let segments: SponsorSegment[] | null = null
let lastError: unknown = null
if (replan) {
  if (!existsSync(out)) die(`--replan needs ${out} from an earlier run`)
  const earlier = JSON.parse(readFileSync(out, "utf-8"))
  if (earlier.slug !== slug) die(`${out} is for ${earlier.slug}, not ${slug}`)
  ;({ model, tokens } = earlier)
  try {
    segments = parseSponsorReply(JSON.stringify({ segments: earlier.segments }), rows.length)
  } catch (e) {
    die(`--replan: ${out} does not fit these captions (${(e as Error).message}); were they cut since?`)
  }
  const moved = earlier.segments.filter((s, k) => s.cut && !sentencesInRows(segments![k], rows))
  if (moved.length)
    die(`--replan: ${moved.map(s => s.brand).join(", ")} no longer sit on their lines; were these captions cut since?`)
}
for (let attempt = 1; attempt <= MAX_ATTEMPTS && !segments; attempt++) {
  try {
    const reply = await runClaude(buildSponsorPrompt({ rows, apple: appleForClaude }), {
      systemPrompt: SYSTEM_PROMPT,
      jsonSchema: SPONSOR_SCHEMA,
      timeoutMs: TIMEOUT_MS,
    })
    tokens = addTokens(tokens, reply.tokens)
    model = reply.model
    segments = parseSponsorReply(reply.structured ?? reply.text, rows.length)
  } catch (e) {
    lastError = e
    progress(`attempt ${attempt}/${MAX_ATTEMPTS} failed: ${(e as Error).message}`)
  }
}
if (!segments) die(`Claude gave no usable answer: ${(lastError as Error | null)?.message}`)

const moveSeam: MoveSeam = ({ edge, near, sentence, sentenceEdge }) => {
  const from = Math.max(0, near - (edge === "start" ? SEAM_WINDOW.before : SEAM_WINDOW.after))
  const to = Math.min(duration, near + (edge === "start" ? SEAM_WINDOW.after : SEAM_WINDOW.before))
  try {
    const { words, silence } = measureWindow(mp3, [from, to], { levels: PAUSE_LEVELS })
    return placeSponsorSeam({ edge, near, sentence, sentenceEdge, words, silence })
  } catch (e) {
    return { at: null, reason: `could not measure: ${(e as Error).message}` }
  }
}

const planned = planSponsorCuts({
  rows,
  segments,
  appleWords: apple?.sentences.flatMap(s => s.words) ?? null,
  sameDelivery,
  adCuts,
  duration,
  moveSeam: existsSync(mp3) ? moveSeam : null,
})

const result = {
  slug,
  apple: { sameDelivery, problem: apple ? appleProblem : "no Apple transcript" },
  model,
  tokens,
  segments: planned,
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`
for (const s of planned)
  progress(
    `${s.category} ${s.brand} (${s.confidence}) lines ${s.beforeLine ?? "start"}–${s.afterLine ?? "end"}: ` +
      (s.cut
        ? `cut ${fmt(s.cut[0])}–${fmt(s.cut[1])} (${(s.cut[1] - s.cut[0]).toFixed(1)}s)`
        : `not cut, ${s.reason}`) +
      (s.seams ?? [])
        .map(m =>
          m.at === null
            ? ` · ${m.edge} stays on Apple: ${m.reason}`
            : ` · ${m.edge} ${m.at >= m.apple ? "+" : ""}${(m.at - m.apple).toFixed(2)}s (${m.level ? `${m.how} ${m.level}` : m.how}, «${m.between.join("» «")}»)`,
        )
        .join(""),
  )
progress(`${formatTokens(tokens)} · wrote ${out}`)
if (json) console.log(JSON.stringify(result))
