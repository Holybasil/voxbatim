#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { TRANSCRIPT_FILE, deliveryProblem, parseTtml } from "./lib/apple-transcript.mjs"
import {
  AGREED_SCHEMA,
  AGREED_SYSTEM_PROMPT,
  JUDGE_SCHEMA,
  SOURCE_NAMES,
  SYSTEM_PROMPT,
  buildAgreedPrompt,
  buildJudgePrompt,
  parseAgreedReply,
  parseJudgeReply,
} from "./lib/caption-judge.mjs"
import { decideLine, retextCommand } from "./lib/caption-verdict.mjs"
import { NO_TOKENS, addTokens, formatTokens, runClaude } from "./lib/claude-cli.mjs"
import { readCsv } from "./lib/csv.mjs"
import { planRetext } from "./lib/retext.mjs"
import { detectSilence } from "./lib/silence.mjs"
import { diffAgainstSource, normalizedReading } from "./lib/transcript-diff.mjs"
import { DEFAULT_CHUNK, DEFAULT_OVERLAP, buildBatches } from "./lib/translate-prompt.mjs"
import { judgeStretches, servedCues, untranscribedStretches } from "./lib/untranscribed.mjs"
import { secondsToTimestamp, timestampToSeconds } from "./lib/vtt-to-sentences.mjs"
import { offsetsByRow } from "./lib/word-times.mjs"
import {
  DEFAULTS as YOUTUBE,
  channelMatches,
  parseYoutubeVtt,
  publisherShort,
  rankVideos,
  videoContainment,
} from "./lib/youtube-captions.mjs"

const USAGE =
  "Usage: node scripts/caption-check.mjs <slug...> [--json] [--diff-only] [--youtube <url|id>] [--no-youtube] [--no-apple] [--root <dir>] [--chunk 300]\n  --chunk is a target: a tail under a quarter of it is spread over the batches before it, so a batch can reach 1.25×."
const MAX_ATTEMPTS = 3
const AGREED_CHUNK = 40
const VERIFY_CANDIDATES = 3
const CHANNEL_LISTING = 600
const RATE_LIMIT_WAITS_MS = [20_000, 60_000]
const JUDGE_TIMEOUT_MS = 10 * 60_000
const CAPTION_LANGUAGES = ["en-orig", "en"]
const APPLE_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "apple-transcript.mjs")
const APPLE_TIMEOUT_MS = 3 * 60_000

const progress = (...a) => console.error(...a)
const die = message => {
  console.error(`✗ ${message}`)
  process.exit(1)
}

const clock = seconds => {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

const groupBy = (items, key) => {
  const groups = new Map()
  for (const item of items) {
    if (!groups.has(key(item))) groups.set(key(item), [])
    groups.get(key(item)).push(item)
  }
  return groups
}

function parseArgs(argv) {
  const opts = {
    slugs: [],
    json: false,
    diffOnly: false,
    youtube: null,
    noYoutube: false,
    noApple: false,
    root: "public/podcast-folder",
    chunk: DEFAULT_CHUNK,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--json") opts.json = true
    else if (a === "--diff-only") opts.diffOnly = true
    else if (a === "--no-youtube") opts.noYoutube = true
    else if (a === "--no-apple") opts.noApple = true
    else if (a === "--youtube") opts.youtube = argv[++i] ?? die("--youtube needs a URL or video id")
    else if (a === "--root") opts.root = argv[++i] ?? die("--root needs a directory")
    else if (a === "--chunk") opts.chunk = Number(argv[++i])
    else if (!a.startsWith("--")) opts.slugs.push(a)
    else die(`Unrecognized argument: ${a}\n${USAGE}`)
  }
  if (!opts.slugs.length) die(`Missing slug\n${USAGE}`)
  if (opts.youtube && opts.slugs.length > 1) die("--youtube names one video, so it takes exactly one slug")
  if (!Number.isInteger(opts.chunk) || opts.chunk < 1) die("--chunk must be a positive integer")
  return opts
}

function ytdlp(args) {
  const result = spawnSync("yt-dlp", ["--no-update", ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
  if (result.error) throw new Error(result.error.code === "ENOENT" ? "yt-dlp not found on PATH" : result.error.message)
  return result
}

const listVideos = (target, extra = []) =>
  ytdlp(["--dump-json", "--flat-playlist", ...extra, target])
    .stdout.split("\n")
    .filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line))
    .map(v => ({ id: v.id, title: v.title, duration: v.duration, channel: v.channel, channelId: v.channel_id }))

function fetchCaptions(id, dir) {
  for (const language of CAPTION_LANGUAGES) {
    for (let attempt = 0; attempt <= RATE_LIMIT_WAITS_MS.length; attempt++) {
      const result = ytdlp([
        "--skip-download",
        "--write-auto-subs",
        "--sub-langs",
        language,
        "--sub-format",
        "vtt",
        "-o",
        join(dir, "%(id)s.%(ext)s"),
        `https://www.youtube.com/watch?v=${id}`,
      ])
      const file = join(dir, `${id}.${language}.vtt`)
      if (existsSync(file)) return { language, text: readFileSync(file, "utf-8") }
      if (!/429/.test(result.stderr) || attempt === RATE_LIMIT_WAITS_MS.length) break
      progress(`   YouTube is rate-limiting; waiting ${RATE_LIMIT_WAITS_MS[attempt] / 1000}s`)
      sleep(RATE_LIMIT_WAITS_MS[attempt])
    }
  }
  return null
}

const videoIdOf = value => value.match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/)?.[1] ?? value

function verify(candidates, ourText, dir, tried) {
  for (const candidate of candidates) {
    if (tried.some(t => t.id === candidate.id)) continue
    const captions = fetchCaptions(candidate.id, dir)
    if (!captions) {
      tried.push({ id: candidate.id, title: candidate.title, problem: "no English captions could be fetched" })
      continue
    }
    const lines = parseYoutubeVtt(captions.text)
    const containment = videoContainment(ourText, lines.map(l => l.text).join(" "))
    tried.push({ id: candidate.id, title: candidate.title, language: captions.language, containment })
    if (containment >= YOUTUBE.minContainment)
      return { video: { ...candidate, language: captions.language, containment }, lines }
  }
  return null
}

function findVideo({ name, publisher, durations, ourText, override }, dir) {
  const tried = []
  if (override) {
    const id = videoIdOf(override)
    const found = verify([{ id, title: "(given with --youtube)" }], ourText, dir, tried)
    return { ...(found ?? { video: null, lines: [] }), tried }
  }

  const episode = { name, publisher, durations }
  const searched = [
    ...listVideos(`ytsearch10:${name}`),
    ...listVideos(`ytsearch10:${publisherShort(publisher)} ${name}`),
  ]
  const ranked = rankVideos(searched, episode)
  const first = verify(ranked.slice(0, VERIFY_CANDIDATES), ourText, dir, tried)
  if (first) return { ...first, tried }

  const channels = [...new Set(searched.filter(v => channelMatches(v.channel, publisher)).map(v => v.channelId))]
  const listed = channels
    .filter(Boolean)
    .flatMap(channelId =>
      listVideos(`https://www.youtube.com/channel/${channelId}/videos`, ["--playlist-end", String(CHANNEL_LISTING)]),
    )
  const fromChannel = rankVideos([...searched, ...listed], episode).filter(v => v.durationMatch)
  const second = verify(fromChannel.slice(0, VERIFY_CANDIDATES + tried.length), ourText, dir, tried)
  return { ...(second ?? { video: null, lines: [] }), tried }
}

function appleTranscript(episodeDir, meta, opts) {
  if (opts.noApple) return { parsed: null, problem: "skipped with --no-apple" }
  const file = join(episodeDir, TRANSCRIPT_FILE)
  if (!existsSync(file)) {
    if (!meta.url) return { parsed: null, problem: "index.json has no Apple Podcasts url" }
    progress("   fetching Apple's transcript")
    const result = spawnSync(process.execPath, [APPLE_SCRIPT, meta.url, "--out", file, "--format", "ttml"], {
      encoding: "utf8",
      timeout: APPLE_TIMEOUT_MS,
    })
    if (result.error) return { parsed: null, problem: result.error.message }
    if (result.status !== 0) {
      const last = result.stderr.trim().split("\n").at(-1)?.replace(/^✗ /, "")
      return { parsed: null, problem: last || `apple-transcript.mjs exited ${result.status}` }
    }
  }
  try {
    return { parsed: parseTtml(readFileSync(file, "utf-8")), problem: null }
  } catch (err) {
    return { parsed: null, problem: err.message }
  }
}

function findStretches(episodeDir, meta) {
  const vttPath = join(episodeDir, "index.source.vtt")
  const mp3Path = join(episodeDir, "index.mp3")
  if (!existsSync(vttPath)) return { stretches: null, problem: "no index.source.vtt to find stretches in" }
  if (!existsSync(mp3Path)) return { stretches: null, problem: "no local index.mp3; fetch it with pull-audio.mjs" }
  try {
    const silence = detectSilence(mp3Path, { duration: meta.durationSeconds ?? null })
    const cues = servedCues(readFileSync(vttPath, "utf-8"), meta.adCuts ?? [])
    return { stretches: untranscribedStretches(cues, silence), problem: null }
  } catch (err) {
    return { stretches: null, problem: err.message }
  }
}

const roundTo = (value, places) => (value == null ? null : Number(value.toFixed(places)))

function agreedAgainstWhisper(texts, sources, findingsByRow) {
  const youtube = sources.find(s => s.name === "youtube")?.diff.substitutions ?? []
  const apple = sources.find(s => s.name === "apple")?.diff.substitutions ?? []
  const spots = []
  for (const a of apple) {
    const y = youtube.find(
      y =>
        y.line === a.line &&
        y.start < a.end &&
        a.start < y.end &&
        normalizedReading(y.heard) === normalizedReading(a.heard),
    )
    if (!y) continue
    const from = Math.min(a.start, y.start)
    const to = Math.max(a.end, y.end)
    const reviewed = (findingsByRow.get(a.line) ?? []).some(f => f.start < to && from < f.end)
    spots.push({
      row: a.line,
      line: a.line + 1,
      text: texts[a.line],
      start: a.start,
      end: a.end,
      span: a.span,
      youtube: y.heard,
      apple: a.heard,
      reviewed,
    })
  }
  return spots
}

const EMPTY_JUDGEMENT = { findings: [], kept: [], rejected: [], failed: [], models: [], tokens: NO_TOKENS }

async function runBatches(batches, { pass, systemPrompt, jsonSchema, buildPrompt, parseReply }) {
  const result = { findings: [], kept: [], rejected: [], failed: [], models: new Set(), tokens: NO_TOKENS }
  for (const [b, batch] of batches.entries()) {
    const label = `${pass} ${b + 1}/${batches.length}`
    let lastError = null
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const reply = await runClaude(buildPrompt(batch), { systemPrompt, jsonSchema, timeoutMs: JUDGE_TIMEOUT_MS })
        result.tokens = addTokens(result.tokens, reply.tokens)
        if (reply.model) result.models.add(reply.model)
        const parsed = parseReply(reply.structured, batch.targets)
        const rowOf = entry => ({ ...entry, row: batch.targets[entry.target].index, pass })
        result.findings.push(...parsed.findings.map(rowOf))
        result.kept.push(...(parsed.kept ?? []).map(rowOf))
        result.rejected.push(...parsed.rejected)
        progress(`   [${label}] ${parsed.findings.length} finding(s) · ${formatTokens(reply.tokens)}`)
        lastError = null
        break
      } catch (err) {
        lastError = err
        progress(`   [${label}] attempt ${attempt}/${MAX_ATTEMPTS} failed: ${err.message}`)
      }
    }
    if (lastError)
      result.failed.push({
        pass,
        from: batch.targets[0].index,
        to: batch.targets.at(-1).index,
        lines: batch.targets.length,
        error: lastError.message,
      })
  }
  return { ...result, models: [...result.models].sort() }
}

function judge(rows, translations, heardByLine, chunk) {
  const targets = rows.map((row, index) => ({
    index,
    en: row.text,
    zh: translations[row.text] ?? null,
    heard: heardByLine.get(index) ?? [],
  }))
  return runBatches(buildBatches(targets, { chunk, overlap: DEFAULT_OVERLAP }), {
    pass: "main",
    systemPrompt: SYSTEM_PROMPT,
    jsonSchema: JUDGE_SCHEMA,
    buildPrompt: buildJudgePrompt,
    parseReply: parseJudgeReply,
  })
}

function judgeAgreed(spots, texts, translations) {
  const targets = [...groupBy(spots, s => s.row)].map(([index, rowSpots]) => ({
    index,
    en: texts[index],
    zh: translations[texts[index]] ?? null,
    prev: texts[index - 1] ?? null,
    next: texts[index + 1] ?? null,
    spots: rowSpots,
  }))
  const batches = []
  for (let i = 0; i < targets.length; i += AGREED_CHUNK) batches.push({ targets: targets.slice(i, i + AGREED_CHUNK) })
  return runBatches(batches, {
    pass: "agreed",
    systemPrompt: AGREED_SYSTEM_PROMPT,
    jsonSchema: AGREED_SCHEMA,
    buildPrompt: batch => buildAgreedPrompt(batch.targets),
    parseReply: parseAgreedReply,
  })
}

const mergeJudgements = (a, b) => ({
  findings: [...a.findings, ...b.findings],
  kept: [...a.kept, ...b.kept],
  rejected: [...a.rejected, ...b.rejected],
  failed: [...a.failed, ...b.failed],
  models: [...new Set([...a.models, ...b.models])].sort(),
  tokens: addTokens(a.tokens, b.tokens),
})

async function checkEpisode(slug, opts, dir) {
  const episodeDir = join(opts.root, slug)
  const csvPath = join(episodeDir, "index.csv")
  const metaPath = join(episodeDir, "index.json")
  for (const p of [csvPath, metaPath]) if (!existsSync(p)) die(`Missing ${p}`)

  const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
  const listPath = join(opts.root, "index.json")
  const listEntry = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf-8")).find(e => e.slug === slug) : null
  const zhPath = join(episodeDir, TRANSLATION_FILE)
  const translations = existsSync(zhPath) ? (JSON.parse(readFileSync(zhPath, "utf-8")).translations ?? {}) : {}
  const rows = readCsv(csvPath)
  const texts = rows.map(r => r.text)

  progress(`▸ ${slug}`)
  let youtube = { video: null, lines: [], tried: [], problem: null }
  if (opts.noYoutube) youtube.problem = "skipped with --no-youtube"
  else {
    try {
      youtube = {
        ...findVideo(
          {
            name: meta.name,
            publisher: listEntry?.publisher ?? meta.name,
            durations: [meta.durationSeconds, meta.sourceDurationSeconds].filter(Number.isFinite),
            ourText: texts.join(" "),
            override: opts.youtube,
          },
          dir,
        ),
        problem: null,
      }
      if (!youtube.video) youtube.problem = "no YouTube video matched this episode's captions"
    } catch (err) {
      youtube.problem = err.message
    }
  }
  progress(
    youtube.video
      ? `   YouTube ${youtube.video.id} (${youtube.video.language}, containment ${youtube.video.containment.toFixed(2)})`
      : `   YouTube: ${youtube.problem}`,
  )

  const apple = appleTranscript(episodeDir, meta, opts)
  progress(
    apple.parsed
      ? `   Apple ${apple.parsed.sentences.length} sentences · ${apple.parsed.duration ?? "?"}s of audio`
      : `   Apple: ${apple.problem}`,
  )

  const sources = []
  if (youtube.video) sources.push({ name: "youtube", diff: diffAgainstSource(texts, youtube.lines) })
  if (apple.parsed) sources.push({ name: "apple", diff: diffAgainstSource(texts, apple.parsed.sentences) })

  const heardByLine = groupBy(
    sources.flatMap(({ name, diff }) => diff.substitutions.map(s => ({ ...s, source: name }))),
    s => s.line,
  )
  const substitutionsByLine = new Map(sources.map(({ name, diff }) => [name, groupBy(diff.substitutions, s => s.line)]))

  const main = opts.diffOnly ? EMPTY_JUDGEMENT : await judge(rows, translations, heardByLine, opts.chunk)
  const pending = agreedAgainstWhisper(
    texts,
    sources,
    groupBy(main.findings, f => f.row),
  ).filter(spot => !spot.reviewed)
  const agreed = opts.diffOnly || !pending.length ? EMPTY_JUDGEMENT : await judgeAgreed(pending, texts, translations)
  const judged = mergeJudgements(main, agreed)

  const byRow = groupBy(judged.findings, f => f.row)

  const lines = []
  for (const [row, findings] of [...byRow].sort((a, b) => a[0] - b[0])) {
    const text = texts[row]
    const decision = decideLine({
      text,
      findings,
      sources: sources.map(({ name, diff }) => ({
        name,
        substitutions: substitutionsByLine.get(name).get(row) ?? [],
        covered: diff.covered[row],
      })),
    })
    let verdict = decision.verdict
    let problem = null
    const alternatives = []
    const dropTranslation = decision.zhFollows
    if (verdict !== "drop") {
      const plan = planRetext({ rows, from: text, to: decision.to })
      if (!plan.ok) {
        verdict = "manual"
        problem = plan.problem
      }
      for (const alt of decision.alternatives)
        if (planRetext({ rows, from: text, to: alt.to }).ok)
          alternatives.push({ ...alt, command: retextCommand(slug, text, alt.to, { dropTranslation }) })
    }
    lines.push({
      line: row + 1,
      time: clock(timestampToSeconds(rows[row].startTime)),
      text,
      prev: texts[row - 1] ?? null,
      next: texts[row + 1] ?? null,
      zh: translations[text] ?? null,
      verdict,
      group: verdict === "ask" ? decision.group : null,
      to: verdict === "drop" ? null : decision.to,
      zhFollows: decision.zhFollows,
      problem,
      command:
        verdict === "auto" || verdict === "ask" ? retextCommand(slug, text, decision.to, { dropTranslation }) : null,
      alternatives,
      items: decision.items.map(item => ({
        span: item.span,
        replacement: item.replacement,
        kind: item.kind,
        confidence: item.confidence,
        cosmetic: item.cosmetic,
        zhFollows: item.zhFollows,
        reason: item.reason,
        sources: item.sources,
        verdict: item.verdict,
        pass: item.pass,
      })),
    })
  }

  const appleDiff = sources.find(s => s.name === "apple")?.diff
  const wordsPath = join(episodeDir, "index.words.json")
  const appleTimelineMatches = apple.parsed
    ? deliveryProblem(apple.parsed, meta, {
        rows,
        perRow: existsSync(wordsPath) ? offsetsByRow(rows, JSON.parse(readFileSync(wordsPath, "utf-8"))) : [],
      }) === null
    : null

  const found = findStretches(episodeDir, meta)
  const untranscribed = found.stretches
    ? judgeStretches(found.stretches, {
        rowStarts: rows.map(r => timestampToSeconds(r.startTime)),
        adCuts: meta.adCuts ?? [],
        apple: apple.parsed
          ? {
              words: apple.parsed.sentences.flatMap(s => s.words),
              timelineMatches: appleTimelineMatches === true,
              insertions: appleDiff.insertions,
              covered: appleDiff.covered,
            }
          : null,
        problem: apple.problem,
      }).map(s => ({
        from: secondsToTimestamp(s.start),
        to: secondsToTimestamp(s.end),
        start: roundTo(s.start, 2),
        end: roundTo(s.end, 2),
        voiced: roundTo(s.voiced, 1),
        afterLine: s.afterLine < 0 ? null : s.afterLine + 1,
        verdict: s.verdict,
        by: s.by,
        heard: s.heard,
        appleBefore: roundTo(s.appleBefore, 2),
        appleAfter: roundTo(s.appleAfter, 2),
        reason: s.reason,
      }))
    : null

  const onlyApple = (appleDiff?.insertions ?? []).map(i => ({
    after: i.after === null ? null : i.after + 1,
    before: i.before === null ? null : i.before + 1,
    heard: i.heard,
    appleTime: clock(i.time),
  }))
  const unreviewed = agreedAgainstWhisper(texts, sources, byRow)
    .filter(spot => !spot.reviewed)
    .map(spot => {
      const kept = judged.kept.find(k => k.row === spot.row && k.start < spot.end && spot.start < k.end)
      return {
        line: spot.line,
        text: spot.text,
        span: spot.span,
        youtube: spot.youtube,
        apple: spot.apple,
        kept: kept?.reason ?? null,
        proposed: kept?.proposed ?? null,
      }
    })
  const linesIn = pass => judged.failed.filter(f => f.pass === pass).reduce((n, f) => n + f.lines, 0)

  const count = verdict => lines.filter(l => l.verdict === verdict).length
  return {
    slug,
    name: meta.name,
    youtube: youtube.video
      ? {
          id: youtube.video.id,
          url: `https://youtu.be/${youtube.video.id}`,
          title: youtube.video.title,
          channel: youtube.video.channel ?? null,
          language: youtube.video.language,
          containment: youtube.video.containment,
        }
      : null,
    youtubeProblem: youtube.problem,
    youtubeTried: youtube.tried,
    apple: apple.parsed
      ? {
          sentences: apple.parsed.sentences.length,
          duration: apple.parsed.duration,
          timelineMatches: appleTimelineMatches,
        }
      : null,
    appleProblem: apple.problem,
    stats: {
      lines: rows.length,
      sources: Object.fromEntries(
        sources.map(({ name, diff }) => [
          name,
          {
            coveredLines: diff.stats.coveredLines,
            differingLines: substitutionsByLine.get(name).size,
            omitted: diff.stats.omitted,
          },
        ]),
      ),
      findings: judged.findings.length,
      rejected: judged.rejected.length,
      auto: count("auto"),
      ask: count("ask"),
      questions: new Set(lines.filter(l => l.verdict === "ask").map(l => l.group)).size,
      manual: count("manual"),
      dropped: count("drop"),
      uncheckedLines: linesIn("main"),
      agreed: {
        spots: pending.length,
        findings: agreed.findings.length,
        kept: unreviewed.length,
        uncheckedLines: linesIn("agreed"),
      },
    },
    failedBatches: judged.failed,
    models: judged.models,
    tokens: judged.tokens,
    lines,
    onlyApple,
    unreviewed,
    untranscribed,
    untranscribedProblem: found.problem,
    ...(opts.diffOnly
      ? {
          missingWords: Object.fromEntries(
            sources.map(({ name, diff }) => [
              name,
              diff.substitutions.filter(s => !s.heard).map(s => ({ line: s.line + 1, span: s.span })),
            ]),
          ),
        }
      : {}),
  }
}

function printEpisode(result, diffOnly) {
  const out = (...a) => console.log(...a)
  const { stats } = result
  out(`▸ ${result.slug}`)
  out(
    result.youtube
      ? `   YouTube: "${result.youtube.title}" ${result.youtube.url} · ${result.youtube.language} · containment ${result.youtube.containment.toFixed(2)}`
      : `   YouTube: none (${result.youtubeProblem})`,
  )
  out(
    result.apple
      ? `   Apple: ${result.apple.sentences} sentences · ${result.apple.duration ?? "?"}s` +
          (result.apple.timelineMatches === false ? " · ⚠ a different delivery, so its times are not ours" : "")
      : `   Apple: none (${result.appleProblem})`,
  )
  if (!result.youtube && !result.apple)
    out("   No recognizer to compare with, so nothing here is applied automatically.")
  for (const [name, s] of Object.entries(stats.sources))
    out(
      `   ${SOURCE_NAMES[name]} covers ${s.coveredLines} of ${stats.lines} lines · reads ${s.differingLines} differently · ${s.omitted} clean-verbatim omission(s) ignored`,
    )

  if (diffOnly) {
    for (const [name, missing] of Object.entries(result.missingWords)) {
      out("")
      out(`  Words ${SOURCE_NAMES[name]} does not have (${missing.length})`)
      for (const m of missing) out(`     line ${m.line}  “${m.span}”`)
    }
  } else {
    out(
      `   ${stats.findings} finding(s) → auto ${stats.auto} · ask ${stats.ask} (${stats.questions} question(s)) · manual ${stats.manual} · dropped ${stats.dropped}`,
    )
    out(
      `   ${stats.agreed.spots} spot(s) where YouTube and Apple agree against the captions went to a second pass: ${stats.agreed.findings} finding(s), ${stats.agreed.kept} left as they are`,
    )
    if (stats.uncheckedLines)
      out(`   ⚠ ${stats.uncheckedLines} line(s) unchecked: a batch failed ${MAX_ATTEMPTS} times`)
    if (stats.agreed.uncheckedLines)
      out(
        `   ⚠ ${stats.agreed.uncheckedLines} line(s) left out of the second pass: a batch failed ${MAX_ATTEMPTS} times`,
      )
    out(`   ${formatTokens(result.tokens)}`)
  }

  for (const line of result.lines.filter(l => l.verdict !== "drop")) {
    out("")
    out(
      `  ${line.verdict.toUpperCase().padEnd(6)} ${line.time}  line ${line.line}${line.group ? `  [${line.group}]` : ""}`,
    )
    out(`     ${line.text}`)
    if (line.to) out(`   → ${line.to}`)
    if (line.zh) out(`     ${line.zh}${line.zhFollows ? "  (follows the misheard word: translate again)" : ""}`)
    for (const item of line.items.filter(i => i.verdict !== "drop")) {
      const heard = Object.entries(item.sources)
        .map(([name, s]) =>
          s.heard.length
            ? `${SOURCE_NAMES[name]} “${s.heard.map(h => h || "(nothing)").join(" / ")}” ${s.support}`
            : `${SOURCE_NAMES[name]} ${s.support}`,
        )
        .join(" · ")
      out(
        `     “${item.span}”→“${item.replacement}” ${item.kind} · ${item.confidence} · ${heard || "no recognizer"}${item.pass === "agreed" ? " · second pass" : ""}`,
      )
      if (item.reason) out(`       ${item.reason}`)
    }
    if (line.problem) out(`     ✗ retext would refuse: ${line.problem}`)
    else if (line.command) out(`     ${line.command}`)
  }

  if (result.unreviewed.length) {
    out("")
    out(
      `  YouTube and Apple agree against the captions${diffOnly ? "" : ", and Claude kept the caption"} (record only)`,
    )
    for (const spot of result.unreviewed) {
      out(`     line ${spot.line}  “${spot.span}”→“${spot.apple || "(nothing)"}”`)
      if (spot.kept) out(`       ${spot.proposed ? `wanted“${spot.proposed}”, but not sure enough: ` : ""}${spot.kept}`)
    }
  }
  if (result.onlyApple.length) {
    out("")
    out("  Words only Apple has (record only)")
    for (const gap of result.onlyApple)
      out(`     after line ${gap.after ?? "–"}  Apple ${gap.appleTime}  ${gap.heard.slice(0, 120)}`)
  }
  out("")
  if (!result.untranscribed) out(`  Untranscribed stretches: not checked (${result.untranscribedProblem})`)
  else if (!result.untranscribed.length) out("  Untranscribed stretches: none")
  else {
    out(`  Untranscribed stretches (${result.untranscribed.length})`)
    for (const s of result.untranscribed) {
      const at = t => (t == null ? "–" : secondsToTimestamp(t))
      const verdict = {
        missing: () => `words missing from the captions: ${s.heard.slice(0, 120)}`,
        mistimed: () => `speech the captions have, timed elsewhere: ${s.heard.slice(0, 120)}`,
        "no-speech": () => `no speech: Apple has no word between ${at(s.appleBefore)} and ${at(s.appleAfter)}`,
        "nothing-missing": () => "nothing missing: Apple's text runs straight from this line to the next",
        unknown: () => "unknown",
      }[s.verdict]()
      out(`     ${s.from}–${s.to} (${s.voiced}s) after line ${s.afterLine ?? "–"}  ${verdict}`)
      if (s.reason) out(`       ${s.reason}`)
    }
  }
  out("")
}

const opts = parseArgs(process.argv.slice(2))
const dir = mkdtempSync(join(tmpdir(), "caption-check-"))
process.on("exit", () => rmSync(dir, { recursive: true, force: true }))

const results = []
for (const slug of opts.slugs) results.push(await checkEpisode(slug, opts, dir))

if (opts.json) console.log(JSON.stringify({ episodes: results }, null, 2))
else for (const result of results) printEpisode(result, opts.diffOnly)

if (results.some(r => r.failedBatches.length)) process.exitCode = 1
