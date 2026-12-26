import type { audioFingerprint } from "./ad-check.ts"
import { clampToCuts, shiftSeconds } from "./ad-cuts.ts"
import { CLAUDE_MISSING_EXIT } from "./claude-cli.ts"
import type { CsvRow } from "./csv.ts"
import { SPEAKER_PREFIX, SPEAKER_PREFIX_MAX_SHARE } from "./decode-runaway.ts"
import type { Span } from "./silence.ts"
import { FILLERS, diffAgainstSource, normalise, normalizedReading, spelledAlike } from "./transcript-diff.ts"
import { timestampToSeconds } from "./vtt-to-sentences.ts"

export const STEPS = [
  "ingest",
  "apple",
  "sponsors",
  "trim",
  "upload",
  "words",
  "captions",
  "retext",
  "dropped",
  "fill",
  "tail",
  "retime",
  "translate",
  "test",
  "spotcheck",
  "commit",
]

export const CONCURRENT = new Set(["upload", "words", "captions"])

export const EDGE_TRIM_MIN_SECONDS = 5

const ADS_LEFT_IN = [/Self-check failed/, /No ad ranges detected/, /no master VTT is available/]
const BROKEN_SEAM = [
  /Seam at .* is (missing|overlap|unverifiable)/,
  /Episode line lies wholly inside a cut/,
  /Episode line spans a whole cut/,
  /Dropped a line the publisher transcript has/,
]
const UNALIGNED_SEAM = /Seam at .* not aligned/
const clean = line => line.replace(/^⚠\s*/, "").trim()
const jsonAfter = (text, marker) => {
  const line = text.split("\n").find(l => l.includes(marker))
  return line ? JSON.parse(line.slice(line.indexOf(marker) + marker.length)) : null
}

export function ingestSignals(text) {
  const lines = text.split("\n")
  return {
    slug: text.match(/▸ slug=(\S+)/)?.[1] ?? null,
    dai: !/no DAI detected/.test(text),
    adsNotCut: lines.filter(l => ADS_LEFT_IN.some(re => re.test(l))).map(clean),
    seams: lines.filter(l => BROKEN_SEAM.some(re => re.test(l))).map(clean),
    unalignedSeams: lines.filter(l => UNALIGNED_SEAM.test(l)).map(clean),
    notes: lines.filter(l => /channel art:/.test(l)).map(clean),
    redecoded: jsonAfter(text, "redecoded after a runaway "),
    runaway: jsonAfter(text, "decode ran away and could not be rescued "),
  }
}

export const ONE_SECOND_MAX_SHARE = 0.3

const millis = (ts: string) => {
  const m = ts.match(/^(\d+):(\d{2}):(\d{2})\.(\d{3})$/)
  if (!m) throw new Error(`unparseable timestamp ${JSON.stringify(ts)}`)
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4])
}

export function decodeProblems(rows: CsvRow[]) {
  if (!rows.length) return []
  const problems: string[] = []
  const prefixes = new Map<string, number>()
  for (const { text } of rows) {
    const prefix = text.match(SPEAKER_PREFIX)?.[0]
    if (prefix) prefixes.set(prefix, (prefixes.get(prefix) ?? 0) + 1)
  }
  const [prefix, count] = [...prefixes].sort((a, b) => b[1] - a[1])[0] ?? ["", 0]
  if (count / rows.length > SPEAKER_PREFIX_MAX_SHARE)
    problems.push(`decode broken: ${count} of ${rows.length} lines start with "${prefix}"`)
  const oneSecond = rows.filter(r => millis(r.endTime) - millis(r.startTime) === 1000).length
  if (oneSecond / rows.length > ONE_SECOND_MAX_SHARE)
    problems.push(`decode broken: ${oneSecond} of ${rows.length} lines are exactly 1.000s long`)
  return problems
}

export function trimPlan(text) {
  if (/no dead air at either edge/.test(text)) return { head: 0, tail: 0 }
  const duration = text.match(/audio measured at ([\d.]+)s/)
  const keep = text.match(/trimming dead air: keep ([\d.]+)s → ([\d.]+)s/)
  if (!duration || !keep) throw new Error("align.ts output has neither a trim plan nor 'no dead air'")
  return {
    head: Number(Number(keep[1]).toFixed(3)),
    tail: Number((Number(duration[1]) - Number(keep[2])).toFixed(3)),
  }
}

export function retextBatch(captions, slug) {
  const episode = captions.episodes.find(e => e.slug === slug)
  if (!episode) return []
  return episode.lines
    .filter(l => l.verdict === "auto" || l.verdict === "ask")
    .map(l => ({ line: l.line, from: l.text, to: l.to, dropTranslation: l.zhFollows }))
}

export function retextResult(text) {
  const m = text.match(
    /applied (\d+) · orphan (\d+) · refused (\d+) · unchecked (\d+) · translations dropped (\d+) · word times dropped (\d+)/,
  )
  if (!m) throw new Error("retext.ts printed no summary line")
  const [applied, orphan, refused, unchecked, translationsDropped, wordTimesDropped] = m.slice(1).map(Number)
  return { applied, orphan, refused, unchecked, translationsDropped, wordTimesDropped }
}

const LARGE_MOVE = /over [\d.]+s: line (\d+) ([+-]\d+)ms (\S+) → (\S+) apple=(agrees|disagrees|none) (".*")$/

export function retimeSignals(text) {
  const moved = text.match(/(\d+) line\(s\) move$/m)
  if (!moved) throw new Error("retime.ts printed no count of moved lines")
  const spread = text.match(/median move (\d+)ms, largest (\d+)ms/)
  const large = text
    .split("\n")
    .map(l => l.trim().match(LARGE_MOVE))
    .filter(Boolean)
    .map(([, line, deltaMs, from, to, apple, quoted]) => ({
      line: Number(line),
      deltaMs: Number(deltaMs),
      from,
      to,
      apple,
      text: JSON.parse(quoted),
    }))
  return {
    moved: Number(moved[1]),
    medianMs: spread ? Number(spread[1]) : 0,
    largestMs: spread ? Number(spread[2]) : 0,
    large,
  }
}

export const HEARD_MIN_WORDS = 3
const CAPTIONED_SHARE = 0.5

const spokenWords = text =>
  text
    .split(/\s+/)
    .map(normalise)
    .filter(w => w && !FILLERS.has(w))

const pairs = words => words.slice(1).map((w, i) => [words[i], w])

export const HEAR_CONTEXT_SECONDS = 5

/**
 * Lines retime started more than 3s later: the stretch they left may hold speech. Apple agreeing
 * with the new start says nothing about that stretch, so those are listened to as well.
 */
export const lateStarts = large => (large ?? []).filter(m => m.deltaMs > 0)

/** The stretch with context on each side: on music alone, whisper makes words up. */
export const hearingWindow = (from, to): Span => [Math.max(0, from - HEAR_CONTEXT_SECONDS), to + HEAR_CONTEXT_SECONDS]

/** The words whisper heard inside the stretch itself, kept only when there are enough of them. */
export const heardStretch = (line, words, from, to) => {
  const heard = words
    .filter(w => w.end > from && w.start < to)
    .map(w => w.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
  return spokenWords(heard).length >= HEARD_MIN_WORDS ? { line, from, to, heard } : null
}

/**
 * The heard stretches the captions still lack, as commit blockers. Read from the files on every
 * commit, so a resume alone never settles one: the words have to be in the captions around it.
 */
export function uncaptionedSpeech(rows, stretches) {
  return (stretches ?? [])
    .filter(s => {
      const near = rows.filter(
        r => timestampToSeconds(r.endTime) > s.from - 1 && timestampToSeconds(r.startTime) < s.to + 1,
      )
      const said = pairs(spokenWords(near.map(r => r.text).join(" ")))
      const heard = pairs(spokenWords(s.heard))
      const captioned = heard.filter(([a, b]) => said.some(([x, y]) => spelledAlike(a, x) && spelledAlike(b, y)))
      return captioned.length < heard.length * CAPTIONED_SHARE
    })
    .map(
      s =>
        `captions miss speech before line ${s.line}: whisper hears "${shorten(s.heard)}" at ${clock(s.from)}–${clock(s.to)}, where no caption has those words. Add them to the captions; a resume alone does not settle this`,
    )
}

export const reviewPicks = (spot, { seamsContinuous }) =>
  spot.picks.filter(p =>
    p.reasons.some(r => r.startsWith("translation-") || r === "fragment" || (r === "ad-seam" && !seamsContinuous)),
  )

export const strayEntries = (headList, workingList, slug) => {
  const committed = new Set(headList.map(e => e.slug))
  return workingList.map(e => e.slug).filter(s => s !== slug && !committed.has(s))
}

export function nextStep({ steps }) {
  for (const name of STEPS) {
    const step = steps[name]
    if (!step) return name
    if (step.status === "needs-judgment" || step.status === "failed") return null
  }
  return null
}

const RUNAWAY_STOP = {
  "at-start": () => "it starts within the first 2 seconds, so there is nothing to restart from",
  short: () => "the restarted decode stopped partway",
  "not-later": restarts => `restarting ${restarts.length}× did not help`,
  limit: restarts => `restarting ${restarts.length}× did not help`,
}

export function runawayJudgment(runaway) {
  const first = runaway.restarts[0] ?? runaway
  return `decode ran away: from ${first.onset}s of the original audio every line gains "${first.prefix}"; ${RUNAWAY_STOP[runaway.reason](runaway.restarts)}`
}

export interface StepState {
  status: string
  judgments?: string[]
  [key: string]: unknown
}

export function resumeState<S extends { steps: Record<string, StepState>; judgments?: string[]; resolved?: string[] }>(
  state: S,
) {
  const steps: Record<string, StepState> = {}
  for (const [name, step] of Object.entries(state.steps)) {
    if (step.status === "failed") continue
    steps[name] =
      step.status === "needs-judgment"
        ? { ...step, status: "done", resolved: step.judgments ?? [], judgments: [] }
        : step
  }
  return { ...state, steps, judgments: [], resolved: [...(state.resolved ?? []), ...(state.judgments ?? [])] }
}

export const MISMATCH_MIN_CAPTION_WORDS = 8
export const MISMATCH_MIN_SOURCE_WORDS = 20

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`

export const MISSING_MIN_SOURCE_WORDS = 12
export const EXTRA_MIN_CAPTION_WORDS = 10
export const EXTRA_MAX_SOURCE_WORDS = 3
const ONE_SIDED_NEAR_LINES = 2
const EXTRA_REPEAT_LOOKBACK = 10

const shorten = (text, n = 30) => {
  const words = text.split(/\s+/).filter(Boolean)
  return words.length > n ? `${words.slice(0, n).join(" ")}…` : words.join(" ")
}

const oneSidedKind = g =>
  g.oursWords < MISMATCH_MIN_CAPTION_WORDS && g.sourceWords >= MISSING_MIN_SOURCE_WORDS
    ? "missing"
    : g.sourceWords <= EXTRA_MAX_SOURCE_WORDS && g.oursWords >= EXTRA_MIN_CAPTION_WORDS
      ? "extra"
      : null

function oneSidedJudgments(texts, diffs) {
  if (diffs.length < 2) return []
  const [a, b] = diffs
  const kinds = diff => diff.gaps.map(g => ({ ...g, kind: oneSidedKind(g) })).filter(g => g.kind)
  const theirs = kinds(b.diff)
  const near = (g, h) =>
    g.kind === h.kind &&
    g.firstLine - ONE_SIDED_NEAR_LINES <= h.lastLine &&
    h.firstLine - ONE_SIDED_NEAR_LINES <= g.lastLine
  return kinds(a.diff).flatMap(g => {
    const h = theirs.find(t => near(g, t))
    if (!h) return []
    const first = Math.min(g.firstLine, h.firstLine)
    const last = Math.max(g.lastLine, h.lastLine)
    const lines = first === last ? `line ${first + 1}` : `lines ${first + 1}–${last + 1}`
    if (g.kind === "missing")
      return [
        `captions miss a stretch: ${lines} (${b.label} ${clock(h.time ?? g.time)}), ${a.label} heard ${g.sourceWords} words and ${b.label} ${h.sourceWords}, the captions have ${Math.max(g.oursWords, h.oursWords)}: ${shorten(h.heard)}`,
      ]
    const from = Math.max(0, first - ONE_SIDED_NEAR_LINES)
    const same: string[] = []
    for (let i = from; i <= last; i++) {
      const j = texts.slice(Math.max(0, i - EXTRA_REPEAT_LOOKBACK), i).lastIndexOf(texts[i])
      if (j !== -1) same.push(`line ${i + 1} repeats line ${Math.max(0, i - EXTRA_REPEAT_LOOKBACK) + j + 1}`)
    }
    return [
      `captions have an extra stretch: around lines ${from + 1}–${last + 1}, ${Math.max(g.oursWords, h.oursWords)} words neither ${a.label} nor ${b.label} heard${same.length ? ` (${same.join(", ")})` : ""}: ${shorten(texts.slice(from, last + 1).join(" "))}`,
    ]
  })
}

export function mismatchJudgments(texts, sources) {
  const diffs = sources.map(({ label, lines }) => ({ label, diff: diffAgainstSource(texts, lines) }))
  const twoSided = diffs.flatMap(({ label, diff }) =>
    diff.mismatches
      .filter(m => m.oursWords >= MISMATCH_MIN_CAPTION_WORDS && m.sourceWords >= MISMATCH_MIN_SOURCE_WORDS)
      .map(
        m =>
          `captions and ${label} disagree over a stretch: lines ${m.firstLine + 1}–${m.lastLine + 1} (${label} ${clock(m.time)}), ${m.oursWords} words in the captions, ${m.sourceWords} in ${label}: ${shorten(m.heard)}`,
      ),
  )
  return [...twoSided, ...oneSidedJudgments(texts, diffs)]
}

export const TAIL_MAX_LINES = 5

const hasWord = text =>
  text.split(/\s+/).some(w => {
    const n = normalise(w)
    return n && !FILLERS.has(n)
  })

export function unheardTail(texts, sources) {
  if (sources.length < 2) return null
  const heard = sources.map(({ lines }) => diffAgainstSource(texts, lines).lastHeardLine)
  if (heard.some(l => l < 0)) return null
  let from = Math.max(...heard) + 1
  while (from < texts.length && normalizedReading(texts[from]) === normalizedReading(texts[from - 1])) from++
  if (from >= texts.length) return null
  const lines = texts.slice(from)
  const where = `lines ${from + 1}–${texts.length}`
  const labels = sources.map(s => s.label).join(" nor ")
  if (lines.length > TAIL_MAX_LINES || !lines.every(hasWord))
    return {
      from,
      problem: `caption tail unheard: neither ${labels} heard ${where}; more than ${TAIL_MAX_LINES} lines, or a line of only fillers, so not deleted automatically: ${shorten(lines.join(" "))}`,
    }
  const kept = new Set(texts.slice(0, from))
  if (lines.some(t => kept.has(t)))
    return {
      from,
      problem: `caption tail unheard: neither ${labels} heard ${where}; the text also appears on an earlier line, so not deleted automatically: ${shorten(lines.join(" "))}`,
    }
  return { from, lines }
}

export function withoutTail(rows, wordsFile, from) {
  const dropped = new Set(rows.slice(from).map(r => r.text))
  const strip = map => (map ? Object.fromEntries(Object.entries(map).filter(([k]) => !dropped.has(k))) : map)
  return {
    rows: rows.slice(0, from),
    wordsFile: wordsFile && {
      ...wordsFile,
      words: strip(wordsFile.words),
      ...(wordsFile.repeats && { repeats: strip(wordsFile.repeats) }),
      ...(wordsFile.apple && { apple: strip(wordsFile.apple) }),
    },
  }
}

export const unsettled = (judgments: string[], resolved: string[] = []) => judgments.filter(j => !resolved.includes(j))

export function commitBlockers({
  steps,
  judgments,
}: {
  steps: Record<string, StepState | undefined>
  judgments?: string[] | null
}) {
  const blockers: string[] = []
  if (steps.test?.status !== "done") blockers.push("the tests have not passed")
  for (const j of judgments ?? []) blockers.push(`waiting on: ${j}`)
  return blockers
}

export const sponsorsToCut = (state, sponsors) =>
  state.data?.sponsorCut || !sponsors ? [] : sponsors.segments.filter(s => s.cut)

export const keepsLocalBackup = state => Boolean(state.data?.sponsorCut || state.data?.adVerdict?.verdict === "cut")

type AudioFingerprint = ReturnType<typeof audioFingerprint>

export function adoptAdVerdict<
  S extends { data?: object },
  V extends { verdict: string; writtenAt?: string; audio?: AudioFingerprint },
>(state: S, verdict: V | null, fingerprint: () => AudioFingerprint) {
  type Adopted = S & { data: { adsNotCut?: string[]; adVerdict?: V } }
  const adopted = (state.data as { adVerdict?: { writtenAt?: string } } | undefined)?.adVerdict
  if (!verdict || (adopted && adopted.writtenAt === verdict.writtenAt)) return state as Adopted
  if (!verdict.audio) throw new Error("it records no audio md5 and duration")
  const audio = fingerprint()
  if (verdict.audio.md5 !== audio.md5)
    throw new Error(`it was written for audio with md5 ${verdict.audio.md5}; index.mp3 is ${audio.md5}`)
  if (Math.abs(verdict.audio.duration - audio.duration) > 0.01)
    throw new Error(`it was written for ${verdict.audio.duration} s of audio; index.mp3 is ${audio.duration} s`)
  return { ...state, data: { ...state.data, adsNotCut: [], adVerdict: verdict } } as Adopted
}

const SLIVER_SECONDS = 0.5
const TEXT_WINDOW_SECONDS = 2

export function placeLeftAds(
  verdict,
  rows: CsvRow[],
  adCuts: readonly Span[],
  sponsorSegments: readonly { brand?: string | null; cut: boolean; delivered: Span | null }[],
) {
  if (verdict?.verdict !== "left") return verdict
  const cuts = [...adCuts].sort((a, b) => a[0] - b[0])
  const times = rows.map(r => [timestampToSeconds(r.startTime), timestampToSeconds(r.endTime)])
  return {
    ...verdict,
    segments: verdict.segments.map(s => {
      const inside = cuts.filter(([a, b]) => a < s.end && b > s.start)
      const cutSeconds = inside.reduce((t, [a, b]) => t + Math.min(b, s.end) - Math.max(a, s.start), 0)
      const laterCut = inside.length
        ? {
            spans: inside,
            brands: sponsorSegments
              .filter(p => p.cut && p.delivered && inside.some(([a, b]) => p.delivered![0] < b && p.delivered![1] > a))
              .map(p => p.brand)
              .filter(Boolean),
          }
        : undefined
      const range = s.end - s.start - cutSeconds > SLIVER_SECONDS ? clampToCuts(s.start, s.end, cuts) : null
      if (!range) return { ...s, lines: null, laterCut }
      const start = shiftSeconds(range[0], cuts)!
      const end = shiftSeconds(range[1], cuts)!
      const byText = times.flatMap(([a, b], i) =>
        s.texts.includes(rows[i].text) && a < end + TEXT_WINDOW_SECONDS && b > start - TEXT_WINDOW_SECONDS ? [i] : [],
      )
      const byTime = times.flatMap(([a, b], i) => ((a + b) / 2 > start && (a + b) / 2 < end ? [i] : []))
      const over = byText.length ? byText : byTime
      if (!over.length) return laterCut ? { ...s, lines: null, laterCut } : s
      const [first, last] = [over[0], over.at(-1)!]
      return {
        ...s,
        lines: [first + 1, last + 1],
        start: times[first][0],
        end: times[last][1],
        texts: rows.slice(first, last + 1).map(r => r.text),
        ...(laterCut && { laterCut }),
      }
    }),
  }
}

export function sponsorFacts({
  sponsors,
  error = null as string | null,
  cut = false,
  cutError = null as string | null,
  adCuts,
}) {
  if (!sponsors) return { problem: error, segments: [], tokens: null }
  return {
    problem: null,
    tokens: sponsors.tokens ?? null,
    segments: sponsors.segments.map(s => {
      const made = Boolean(s.cut) && cut
      const seam = !made ? null : s.beforeLine === null ? 0 : shiftSeconds(s.delivered[0], adCuts)
      return {
        brand: s.brand,
        category: s.category,
        cut: made,
        reason: !s.cut || cut ? s.reason : cutError ? `cutting failed: ${cutError}` : "the run did not reach the cut",
        delivered: made ? s.delivered : null,
        seam: seam === null ? null : Number(seam.toFixed(3)),
        beforeLine: s.beforeLine,
        beforeText: s.beforeText,
        afterLine: s.afterLine,
        afterText: s.afterText,
      }
    }),
  }
}

export function selectedRecord(
  prev: { url: string; selectedAt: string } | null,
  { url, title, show, now }: { url: string; title?: string; show?: string; now: string },
) {
  const selectedAt = prev?.url === url ? prev.selectedAt : now.replace(/\.\d+Z$/, "Z")
  return { url, ...(title === undefined ? {} : { title }), ...(show === undefined ? {} : { show }), selectedAt }
}

const READ_CONTEXT_LINES = 2
const READ_MOVED_MAX_SECONDS = 2

const captionItem = (rows: CsvRow[], translations: Record<string, string>, i: number, bold = false) => {
  const line = `${i + 1} · ${clock(timestampToSeconds(rows[i].startTime))} · ${rows[i].text}`
  return `- ${bold ? `**${line}**` : line}\n  ${translations[rows[i].text] ?? "(no translation)"}`
}

export interface HeardSource {
  label: string
  words: { start: number; end: number; text: string }[] | null
  none: string
}

const heardOver = (heard: HeardSource[], from: number, to: number) =>
  heard.map(({ label, words, none }) => {
    if (!words) return `${label}: ${none}`
    const said = words.filter(w => (w.start + w.end) / 2 >= from && (w.start + w.end) / 2 < to).map(w => w.text)
    return `${label} (${clock(from)}–${clock(to)}): ${said.length ? `“${said.join(" ")}”` : "no words here"}`
  })

export const claudeMissingStep = (code: number | null) =>
  code === CLAUDE_MISSING_EXIT
    ? {
        status: "failed",
        notes: ["claude not found on PATH or in ~/.local/bin; install it and resume, which runs this step again"],
      }
    : null

export function readContext(
  rows: CsvRow[],
  translations: Record<string, string>,
  picks: { index: number; start: number; text: string; reasons: string[] }[],
  heard: HeardSource[] = [],
) {
  if (!picks.length) return null
  const sections = picks.map(pick => {
    const away = (i: number) => Math.abs(timestampToSeconds(rows[i].startTime) - pick.start)
    const index = rows.reduce(
      (best, r, i) =>
        r.text === pick.text && away(i) <= READ_MOVED_MAX_SECONDS && (best === -1 || away(i) < away(best)) ? i : best,
      -1,
    )
    const reasons = pick.reasons.join(", ")
    if (index === -1)
      return `## What was line ${pick.index + 1} is no longer in the captions · ${reasons}\n\n“${pick.text}”`
    const from = Math.max(0, index - READ_CONTEXT_LINES)
    const to = Math.min(rows.length - 1, index + READ_CONTEXT_LINES)
    const items: string[] = []
    for (let i = from; i <= to; i++) items.push(captionItem(rows, translations, i, i === index))
    const start = timestampToSeconds(rows[index].startTime)
    const heardLines = heardOver(heard, start, timestampToSeconds(rows[index].endTime))
    const below = heardLines.length ? `\n\n${heardLines.join("\n")}` : ""
    return `## Line ${index + 1} · ${clock(start)} · ${reasons}\n\n${items.join("\n")}${below}`
  })
  return `# Lines to read (${picks.length})\n\n${sections.join("\n\n")}\n`
}

export function missedContext(
  rows: CsvRow[],
  translations: Record<string, string>,
  served: { start: number; end: number; text: string }[] | null,
  stretches: { line: number; from: number; to: number; heard: string }[],
) {
  if (!stretches.length) return null
  const sections = stretches.map(s => {
    const [from, to] = hearingWindow(s.from, s.to)
    const span = `${clock(from)}–${clock(to)}`
    const [apple] = heardOver([{ label: "Apple", words: served, none: "no Apple transcript" }], from, to)
    const items = rows.flatMap((r, i) =>
      timestampToSeconds(r.endTime) > from && timestampToSeconds(r.startTime) < to
        ? [captionItem(rows, translations, i)]
        : [],
    )
    return `## Before line ${s.line} · ${clock(s.from)}–${clock(s.to)}\n\nwhisper on re-hearing this stretch: “${s.heard}”\n${apple}\n\nCaptions (${span}):\n\n${items.join("\n")}`
  })
  return `# Speech the captions may miss, blocking the commit (${stretches.length})\n\n${sections.join("\n\n")}\n`
}
