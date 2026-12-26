/**
 * Deriving DAI ad ranges and shifting the timeline. Pure — no network, no filesystem.
 *
 * - The publisher `<podcast:transcript>` is authored against the **ad-free master**; whisper
 *   transcribes the **delivered stream**. Delivered = master + DAI-inserted ads, so contiguous
 *   stretches that appear only on the whisper side are the ads.
 * - Only the master's **text** is used as a reference — its timeline is untrustworthy under DAI,
 *   which is exactly why ingest falls back to whisper in the first place.
 * - The metric is word-trigram containment rather than exact word equality: whisper and human
 *   transcription always differ on wording, numbers, and proper nouns, and exact comparison
 *   misclassifies body text as ads. Trigram containment is insensitive to that noise, while ad copy
 *   is entirely absent from the master and scores near 0 — the two classes separate cleanly.
 */
import { splitWords } from "./align-words.ts"
import type { Span } from "./silence.ts"
import {
  type Cue,
  type Sentence,
  cuesToSentences,
  parseVtt,
  secondsToTimestamp,
  timestampToSeconds,
} from "./vtt-to-sentences.ts"

interface ScoredCue extends Cue {
  score: number | null
  isAd: boolean
}

interface CueBlock {
  first: number
  last: number
}

export interface WordsFile {
  whisperModel?: string
  dtwPreset?: string
  words?: Record<string, number[]>
  repeats?: Record<string, (number[] | null)[]>
  apple?: Record<string, true | number[]>
}

export interface CutJoin {
  cut: Span
  before?: { line: number; text: string } | null
  after?: { line: number; text: string } | null
}

export interface Seam {
  cut: Span
  trimmedAt: number
  status: "unverifiable" | "continuous" | "missing" | "overlap"
  missing: string
}

export interface PlannedSeam {
  cut: number
  edge: "start" | "end"
  boundary: number
  window: Span
}

export interface SeamWord {
  text: string
  end: number
}

export interface SilenceLevel {
  level: string
  ranges: Span[]
}

export type AlignedSeam =
  { at: number; gap: Span; between: [string, string]; silence: Span; level: string } | { at: null; reason: string }

export const DEFAULTS = {
  /** Containment below this enters the ad state. Ad copy is absent from the master; measured 0.00–0.14. */
  enterAdBelow: 0.25,
  /** Containment above this leaves the ad state. Body text measured 0.85–1.00. */
  exitAdAbove: 0.6,
  /** Stretches shorter than this are not ads — keeps transcription noise from becoming a cut point. */
  minCutSeconds: 5,
}

export const normalizeWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean)

export const trigramsOf = (words: readonly string[]) => {
  const out: string[] = []
  for (let i = 0; i + 2 < words.length; i++) out.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)
  return out
}

const masterWordsOf = (masterVtt: string) =>
  normalizeWords(
    parseVtt(masterVtt)
      .map(c => c.text)
      .join(" "),
  )

/** Trigram containment of a cue's text within the master; null when there are too few words to form one. */
export const containment = (text: string, masterSet: ReadonlySet<string>) => {
  const grams = trigramsOf(normalizeWords(text))
  if (!grams.length) return null
  let hit = 0
  for (const g of grams) if (masterSet.has(g)) hit++
  return hit / grams.length
}

/**
 * `whisperVtt` is the delivered-stream transcript (trustworthy timeline); `masterVtt` the publisher
 * master transcript (text only). The returned `blocks` are the cue index ranges behind `cuts`; a
 * short run with `isAd` set is in neither.
 */
export function detectAdCuts(
  whisperVtt: string,
  masterVtt: string,
  options: Partial<typeof DEFAULTS> = {},
): { cuts: Span[]; cues: ScoredCue[]; blocks: CueBlock[] } {
  const { enterAdBelow, exitAdAbove, minCutSeconds } = { ...DEFAULTS, ...options }

  const whisperCues = parseVtt(whisperVtt)
  const masterSet = new Set(trigramsOf(masterWordsOf(masterVtt)))
  if (!masterSet.size) return { cuts: [], cues: [], blocks: [] }

  const scores = whisperCues.map(cue => containment(cue.text, masterSet))

  /*
   * Schmitt trigger (hysteresis, two thresholds) rather than a single threshold.
   *
   * - Ads are **contiguous blocks**, and a single threshold gets fragmented by the occasional
   *   high-scoring sentence inside one
   * - Measured: generic lines such as "Eventually, people are going to want to learn more about your
   *   work." coincidentally share trigrams with the master and score 0.30, which at a single 0.25
   *   threshold carves an "island of body text" out of the middle of an ad
   * - Entering the ad state demands a very low score; leaving demands a clearly high one. Anything
   *   in between holds the current state, as does a null score (cue too short to form a trigram).
   */
  const flags: boolean[] = []
  let inAd = false
  for (const score of scores) {
    if (score !== null) {
      if (!inAd && score < enterAdBelow) inAd = true
      else if (inAd && score > exitAdAbove) inAd = false
    }
    flags.push(inAd)
  }

  const cues = whisperCues.map((cue, i) => ({ ...cue, score: scores[i], isAd: flags[i] }))

  const runs: CueBlock[] = []
  cues.forEach((cue, i) => {
    if (!cue.isAd) return
    const last = runs.at(-1)
    if (last && last.last === i - 1) last.last = i
    else runs.push({ first: i, last: i })
  })
  const blocks = runs.filter(b => cues[b.last].end - cues[b.first].start >= minCutSeconds)

  return { cuts: blocks.map((b): Span => [cues[b.first].start, cues[b.last].end]), cues, blocks }
}

/** The publisher transcript when it parses as captions; null when the feed handed over something else. */
export const usableMaster = (text: string | null | undefined) => (text && parseVtt(text).length ? text : null)

/** Total duration covered by adCuts. */
export const totalCutSeconds = (cuts: readonly Span[]) => cuts.reduce((sum, [s, e]) => sum + (e - s), 0)

export const clampCuts = (cuts: readonly Span[], duration: number) =>
  cuts.map(([s, e]): Span => [Math.max(0, s), Math.min(e, duration)]).filter(([s, e]) => e - s > 0.001)

const SEAM_SIDE_WORDS = 15
const SEAM_SLACK_WORDS = 3

export const locateInMaster = (words: readonly string[], positions: Map<string, number[]>) => {
  const votes: number[] = []
  trigramsOf(words).forEach((g, i) => (positions.get(g) ?? []).forEach(p => votes.push(p - i)))
  let best: { v: number; n: number } | null = null
  for (const v of votes) {
    const n = votes.filter(w => Math.abs(w - v) <= 2).length
    if (!best || n > best.n) best = { v, n }
  }
  return best && best.n >= 2 ? best.v : null
}

export const masterIndex = (words: string[]) => {
  const positions = new Map<string, number[]>()
  trigramsOf(words).forEach((g, i) => positions.set(g, [...(positions.get(g) ?? []), i]))
  return { words, positions }
}

export function checkSeams(sentences: readonly Sentence[], cuts: readonly Span[], masterVtt: string): Seam[] {
  const { words: master, positions } = masterIndex(masterWordsOf(masterVtt))
  const kept = sentences
    .map(s => ({ start: timestampToSeconds(s.startTime), end: timestampToSeconds(s.endTime), text: s.text }))
    .filter(s => s.end > s.start && shiftSeconds(s.start, cuts) !== null && shiftSeconds(s.end, cuts) !== null)

  return [...cuts]
    .sort((a, b) => a[0] - b[0])
    .map(([s, e]): Seam => {
      const seam = { cut: [s, e] as Span, trimmedAt: shiftSeconds(s, cuts)! }
      const before = kept
        .filter(k => k.end <= s + 0.001)
        .flatMap(k => normalizeWords(k.text))
        .slice(-SEAM_SIDE_WORDS)
      const after = kept
        .filter(k => k.start >= e - 0.001)
        .flatMap(k => normalizeWords(k.text))
        .slice(0, SEAM_SIDE_WORDS)
      const beforeAt = before.length ? locateInMaster(before, positions) : null
      const end = !before.length ? 0 : beforeAt === null ? null : beforeAt + before.length
      const start = after.length ? locateInMaster(after, positions) : master.length
      if (end === null || start === null) return { ...seam, status: "unverifiable", missing: "" }
      const gap = start - end
      if (Math.abs(gap) <= SEAM_SLACK_WORDS) return { ...seam, status: "continuous", missing: "" }
      return gap > 0
        ? { ...seam, status: "missing", missing: master.slice(end, start).join(" ") }
        : { ...seam, status: "overlap", missing: "" }
    })
}

export function seamReport(seams: readonly Seam[]) {
  const broken = seams.filter(s => s.status !== "continuous")
  if (!broken.length)
    return { ok: true, lines: [`seams: all ${seams.length} continuous with the publisher transcript`] }
  return {
    ok: false,
    lines: broken.map(
      s =>
        `Seam at ${secondsToTimestamp(s.trimmedAt)} (delivered ${s.cut[0].toFixed(2)}s → ${s.cut[1].toFixed(2)}s) is ${s.status}${s.missing ? `: «${s.missing}»` : ""}`,
    ),
  }
}

/** Complement of adCuts — the audio ranges to keep. */
export function keepRanges(cuts: readonly Span[], totalDuration: number): Span[] {
  const sorted = [...cuts].sort((a, b) => a[0] - b[0])
  const keep: Span[] = []
  let cursor = 0
  for (const [s, e] of sorted) {
    if (s > cursor) keep.push([cursor, Math.min(s, totalDuration)])
    cursor = Math.max(cursor, e)
  }
  if (cursor < totalDuration) keep.push([cursor, totalDuration])
  return keep.filter(([s, e]) => e - s > 0.001)
}

/** Delivered time → trimmed time; returns null when the moment falls inside an ad range. */
export function shiftSeconds(t: number, cuts: readonly Span[]): number | null {
  let shift = 0
  for (const [s, e] of [...cuts].sort((a, b) => a[0] - b[0])) {
    if (t >= e) shift += e - s
    else if (t > s) return null // inside an ad range
  }
  return t - shift
}

/**
 * Trimmed time → delivered time. The inverse of shiftSeconds, which is total in this direction:
 * every trimmed instant maps back to exactly one delivered instant.
 */
export function unshiftSeconds(t: number, cuts: readonly Span[]): number {
  let out = t
  for (const [s, e] of [...cuts].sort((a, b) => a[0] - b[0])) if (out >= s) out += e - s
  return out
}

/**
 * Fold a head/tail trim of the **trimmed** file back into the delivered-timeline cut list.
 *
 * Dead air at an edge is always adjacent to an existing cut (or to the file boundary), so absorbing
 * it keeps adCuts a complete, gap-free description of delivered → served. That is the property worth
 * protecting: the delivered audio is long gone, and adCuts plus sourceDurationSeconds are the only
 * record of what was removed.
 *
 * `cuts` are the existing delivered-timeline ranges; `headCut`/`tailCut` are the range kept,
 * expressed on the current trimmed timeline.
 */
export function mergeEdgeCuts(
  cuts: readonly Span[],
  {
    headCut,
    tailCut,
    trimmedDuration,
    sourceDuration,
  }: { headCut: number; tailCut: number; trimmedDuration: number; sourceDuration: number },
): Span[] {
  const next = [...cuts].sort((a, b) => a[0] - b[0]).map(([s, e]): Span => [s, e])

  if (headCut > 0.001) {
    const boundary = unshiftSeconds(headCut, cuts)
    if (next.length && next[0][0] <= 0.001) next[0][1] = boundary
    else next.unshift([0, boundary])
  }

  if (tailCut < trimmedDuration - 0.001) {
    const boundary = unshiftSeconds(tailCut, cuts)
    while (next.length && next[next.length - 1][0] >= boundary) next.pop()
    const last = next[next.length - 1]
    if (last && last[1] >= boundary) last[1] = sourceDuration
    else next.push([boundary, sourceDuration])
  }

  return next.map(([s, e]): Span => [Number(s.toFixed(3)), Number(e.toFixed(3))])
}

/** Delivered time → trimmed time, where a time inside a cut lands on its seam instead of null. */
export const collapseSeconds = (t: number, cuts: readonly Span[]) => {
  let shift = 0
  for (const [s, e] of [...cuts].sort((a, b) => a[0] - b[0])) {
    if (t >= e) shift += e - s
    else if (t > s) return s - shift
  }
  return t - shift
}

const mergeTouching = (ranges: readonly Span[]) =>
  [...ranges]
    .sort((a, b) => a[0] - b[0])
    .reduce<Span[]>((out, [s, e]) => {
      const last = out.at(-1)
      if (last && s <= last[1] + 0.001) last[1] = Math.max(last[1], e)
      else out.push([s, e])
      return out
    }, [])

const wordCount = (text: string) => splitWords(text).length

export function keptPart(line: string, kept: string): "whole" | "before" | "after" | null {
  if (kept === line) return "whole"
  if (!kept.trim() || kept !== kept.trim()) return null
  if (line.startsWith(kept) && /\s/.test(line[kept.length])) return "before"
  if (line.endsWith(kept) && /\s/.test(line[line.length - kept.length - 1])) return "after"
  return null
}

function joinPlan(
  joins: readonly CutJoin[],
  sentences: readonly Sentence[],
  sorted: readonly Span[],
  ms: (t: number) => number,
) {
  const drop = new Set<number>()
  const text = new Map<number, string>()
  const startAt = new Map<number, number>()
  const endAt = new Map<number, number>()
  const quote = (i: number) => `line ${i + 1} «${sentences[i].text}»`
  for (const { cut, before, after } of joins) {
    const [s, e] = cut
    if (!sorted.some(([a, b]) => a === s && b === e)) throw new Error(`Join ${s}-${e} is not one of the cuts`)
    const seam = ms(s)
    for (const [side, name] of [
      [before, "before"],
      [after, "after"],
    ] as const) {
      if (!side) continue
      if (!sentences[side.line]) throw new Error(`The sentence ${name}, line ${side.line + 1}, is past the captions`)
      const part = keptPart(sentences[side.line].text, side.text)
      if (part !== "whole" && part !== name)
        throw new Error(`The sentence ${name}, ${quote(side.line)}, does not read «${side.text}»`)
    }
    if (before) {
      if (timestampToSeconds(sentences[before.line].startTime) >= s)
        throw new Error(`The sentence before, ${quote(before.line)}, starts inside the cut ${s}-${e}`)
      text.set(before.line, before.text)
      endAt.set(before.line, seam)
    }
    if (after) {
      if (timestampToSeconds(sentences[after.line].endTime) <= e)
        throw new Error(`The sentence after, ${quote(after.line)}, ends inside the cut ${s}-${e}`)
      text.set(after.line, after.text)
      startAt.set(after.line, seam)
    }
    for (let i = before ? before.line + 1 : 0; i < (after ? after.line : sentences.length); i++) drop.add(i)
  }
  return { drop, text, startAt, endAt }
}

interface CutLine {
  i: number
  k: number
  original: string
  text: string
  retexted: boolean
  start: number
  end: number
}

interface MovedEntry {
  offsets: number[] | null
  apple: boolean
}

function rebuildWords(
  words: WordsFile,
  kept: readonly CutLine[],
  affected: ReadonlySet<string>,
  moved: (line: CutLine) => MovedEntry,
) {
  const next = {
    ...words,
    words: { ...words.words },
    repeats: { ...words.repeats },
    apple: { ...words.apple },
  }
  for (const t of affected) {
    delete next.words[t]
    delete next.repeats[t]
    delete next.apple[t]
    const said = kept.filter(k => k.text === t)
    const entries = said.map(moved)
    if (said.length === 1) {
      if (entries[0].offsets) next.words[t] = entries[0].offsets
      if (entries[0].apple) next.apple[t] = true
    } else if (said.length > 1) {
      next.repeats[t] = entries.map(x => x.offsets)
      const apple = entries.flatMap((x, k) => (x.apple ? [k] : []))
      if (apple.length) next.apple[t] = apple
    }
  }
  for (const key of ["repeats", "apple"] as const) if (!Object.keys(next[key]).length) delete next[key]
  return next
}

export function cutTrimmed({
  sentences,
  words,
  cuts,
  priorCuts = [],
  joins = [],
}: {
  sentences: readonly Sentence[]
  words: WordsFile | null
  cuts: readonly Span[]
  priorCuts?: readonly Span[]
  joins?: readonly CutJoin[]
}) {
  const sorted = [...cuts].sort((a, b) => a[0] - b[0])
  for (const [i, [s, e]] of sorted.entries()) {
    if (!(e > s)) throw new Error(`Cut ${s}-${e} is empty`)
    if (i > 0 && s < sorted[i - 1][1]) throw new Error(`Cuts ${sorted[i - 1].join("-")} and ${s}-${e} overlap`)
  }

  const ms = (t: number) => Math.round(collapseSeconds(t, sorted) * 1000)
  const starts = sentences.map(r => timestampToSeconds(r.startTime))
  const plan = joinPlan(joins, sentences, sorted, ms)
  const occurrence = new Map<string, number>()
  const lines = sentences.map((r, i): CutLine => {
    const k = occurrence.get(r.text) ?? 0
    occurrence.set(r.text, k + 1)
    const text = plan.text.get(i) ?? r.text
    return {
      i,
      k,
      original: r.text,
      text,
      retexted: text !== r.text,
      start: plan.startAt.get(i) ?? ms(starts[i]),
      end: plan.endAt.get(i) ?? ms(timestampToSeconds(r.endTime)),
    }
  })
  const kept = lines.filter(l => !plan.drop.has(l.i))
  const next = kept.map(l => {
    if (l.end <= l.start) throw new Error(`The cuts would remove a whole line: «${l.original}»`)
    return {
      ...sentences[l.i],
      text: l.text,
      startTime: secondsToTimestamp(l.start / 1000),
      endTime: secondsToTimestamp(l.end / 1000),
    }
  })

  const moveOffsets = (offsets: readonly number[], line: CutLine) =>
    offsets.map(o => ms(starts[line.i] + o / 1000) - line.start)
  const lineOf = new Map(lines.map(l => [`${l.k}\u0000${l.original}`, l]))
  const occurrenceLine = (text: string, k: number) => lineOf.get(`${k}\u0000${text}`)
  const affected = new Set([
    ...lines.filter(l => plan.drop.has(l.i) || l.retexted).map(l => l.original),
    ...kept.filter(l => l.retexted).map(l => l.text),
  ])

  const movedWords = words && {
    ...words,
    words: Object.fromEntries(
      Object.entries(words.words ?? {}).map(([text, offsets]) => {
        const line = occurrenceLine(text, 0)
        return [text, line === undefined ? offsets : moveOffsets(offsets, line)]
      }),
    ),
    ...(words.repeats && {
      repeats: Object.fromEntries(
        Object.entries(words.repeats).map(([text, list]) => [
          text,
          list.map((offsets, k) => {
            const line = occurrenceLine(text, k)
            return offsets === null || line === undefined ? offsets : moveOffsets(offsets, line)
          }),
        ]),
      ),
    }),
  }
  const movedEntry = (line: CutLine): MovedEntry => {
    const repeated = words!.repeats?.[line.original]
    const offsets = repeated ? (repeated[line.k] ?? null) : (words!.words?.[line.original] ?? null)
    const apple = words!.apple?.[line.original]
    const entry = {
      offsets: offsets && moveOffsets(offsets, line),
      apple: repeated ? Array.isArray(apple) && apple.includes(line.k) : apple === true,
    }
    if (!line.retexted) return entry
    const part = keptPart(line.original, line.text)
    const count = wordCount(line.text)
    if (!offsets || offsets.length !== wordCount(line.original) || (part !== "before" && part !== "after"))
      return { offsets: null, apple: false }
    const keptAt = (list: readonly number[]) => (part === "before" ? list.slice(0, count) : list.slice(-count))
    const cutAway = keptAt(offsets).some(o => {
      const t = starts[line.i] + o / 1000
      return sorted.some(([s, e]) => t > s && t < e)
    })
    return cutAway ? { offsets: null, apple: false } : { offsets: keptAt(entry.offsets!), apple: entry.apple }
  }
  const nextWords = movedWords && affected.size ? rebuildWords(movedWords, kept, affected, movedEntry) : movedWords

  const delivered = sorted.map(([s, e]): Span => [unshiftSeconds(s, priorCuts), unshiftSeconds(e, priorCuts)])
  const adCuts = mergeTouching([...priorCuts.map(([s, e]): Span => [s, e]), ...delivered]).map(([s, e]): Span => [
    Number(s.toFixed(3)),
    Number(e.toFixed(3)),
  ])
  const drift = totalCutSeconds(adCuts) - totalCutSeconds(priorCuts) - totalCutSeconds(sorted)
  if (Math.abs(drift) > 0.005) throw new Error(`adCuts grew by ${drift.toFixed(3)}s more than was cut`)

  return {
    sentences: next,
    words: nextWords,
    adCuts,
    dropped: lines.filter(l => plan.drop.has(l.i)).map(l => ({ line: l.i, text: l.original })),
    retexted: kept.filter(l => l.retexted).map(l => ({ line: l.i, from: l.original, to: l.text })),
  }
}

export const SEAM_DEFAULTS = {
  confirmWords: 4,
  pullIntoSilence: 0.2,
  windowSeconds: 15,
}

/** The cuts detectAdCuts' blocks stand for, before any seam is moved onto the audio. */
export function planCuts(
  cues: readonly Cue[],
  blocks: readonly CueBlock[],
  masterVtt: string,
  duration: number,
  options: Partial<typeof SEAM_DEFAULTS> = {},
): { cuts: Span[]; isAd: boolean[]; seams: PlannedSeam[] } {
  const { windowSeconds } = { ...SEAM_DEFAULTS, ...options }
  const { words: master, positions } = masterIndex(masterWordsOf(masterVtt))
  const isAd = cues.map(() => false)
  const cuts: Span[] = []
  const seams: PlannedSeam[] = []
  const windowAround = (boundary: number, prev: Cue, next: Cue): Span => [
    Math.max(0, Math.min(prev.start, boundary - windowSeconds)),
    Math.min(duration, Math.max(next.end, boundary + windowSeconds)),
  ]

  for (const block of blocks) {
    if (cues[block.first].start >= duration) break
    const before = cues
      .slice(0, block.first)
      .filter((_, i) => !isAd[i])
      .flatMap(c => normalizeWords(c.text))
      .slice(-SEAM_SIDE_WORDS)
    const at = before.length ? locateInMaster(before, positions) : null
    const episodeOver = at !== null && at + before.length >= master.length - SEAM_SLACK_WORDS
    const last = episodeOver ? cues.length - 1 : block.last
    for (let i = block.first; i <= last; i++) isAd[i] = true

    const start = block.first === 0 ? 0 : cues[block.first].start
    const end = last === cues.length - 1 ? duration : Math.min(cues[last].end, duration)
    const cut = cuts.push([start, end]) - 1
    if (block.first > 0)
      seams.push({
        cut,
        edge: "start",
        boundary: start,
        window: windowAround(start, cues[block.first - 1], cues[block.first]),
      })
    if (end < duration)
      seams.push({ cut, edge: "end", boundary: end, window: windowAround(end, cues[last], cues[last + 1]) })
    if (episodeOver) break
  }
  return { cuts, isAd, seams }
}

const ORDER_DRIFT_WORDS = 50

/**
 * Which of whisper's words are the episode's: a word is when a trigram it is part of is in the
 * publisher transcript. Given the seam, the trigram must also sit where the episode side's words do.
 * Each trigram's offset is its master position less its index among the normalized tokens of `words`
 * (so "U-P-W-O-R-K.com." counts as several); every master position votes. The offset with the most
 * votes within ±2, from trigrams on the episode side, is the episode's; a trigram counts only within
 * ORDER_DRIFT_WORDS tokens of it. Fewer than 2 such votes, or a seam without word `end`s, leaves
 * position out of it. A word with nothing to normalize takes the side of the word before it.
 *
 * With `seam`, the episode side is before `boundary` when the ad starts there, after it when the ad
 * ends there.
 */
export function episodeWords(
  words: readonly SeamWord[],
  masterVtt: string,
  seam: Pick<PlannedSeam, "edge" | "boundary"> | null = null,
): boolean[] {
  const { positions } = masterIndex(masterWordsOf(masterVtt))
  const flat = words.flatMap((w, i) => normalizeWords(w.text).map(token => ({ token, i })))
  const grams: Gram[] = []
  for (let k = 0; k + 2 < flat.length; k++) {
    const at = positions.get(`${flat[k].token} ${flat[k + 1].token} ${flat[k + 2].token}`)
    if (at) grams.push({ k, offsets: at.map(p => p - k) })
  }
  const line = seam ? episodeLine(grams, flat, words, seam) : null
  const inEpisode = words.map(() => false)
  for (const { k, offsets } of grams)
    if (line === null || offsets.some(d => Math.abs(d - line) <= ORDER_DRIFT_WORDS))
      for (const q of [k, k + 1, k + 2]) inEpisode[flat[q].i] = true
  words.forEach((w, i) => {
    if (i > 0 && !normalizeWords(w.text).length) inEpisode[i] = inEpisode[i - 1]
  })
  return inEpisode
}

interface Gram {
  k: number
  offsets: number[]
}

function episodeLine(
  grams: readonly Gram[],
  flat: readonly { token: string; i: number }[],
  words: readonly SeamWord[],
  { edge, boundary }: Pick<PlannedSeam, "edge" | "boundary">,
) {
  const onEpisodeSide = (i: number) => (edge === "start" ? words[i].end <= boundary : words[i].end > boundary)
  const votes = grams.filter(g => onEpisodeSide(flat[g.k].i)).flatMap(g => g.offsets)
  let best: { v: number; n: number } | null = null
  for (const v of votes) {
    const n = votes.filter(w => Math.abs(w - v) <= 2).length
    if (!best || n > best.n) best = { v, n }
  }
  return best && best.n >= 2 ? best.v : null
}

/**
 * Where the words change side, counting a change only once `confirmWords` words in a row agree.
 * Each change's `at` is the first word on the new side.
 */
export function sideChanges(
  inEpisode: readonly boolean[],
  confirmWords = SEAM_DEFAULTS.confirmWords,
): { at: number; to: "ad" | "episode" }[] {
  const out: { at: number; to: "ad" | "episode" }[] = []
  let side: "ad" | "episode" | null = null
  for (let k = 0; k + confirmWords <= inEpisode.length; k++) {
    const run = inEpisode.slice(k, k + confirmWords)
    if (!run.every(v => v === run[0])) continue
    const next = run[0] ? "episode" : "ad"
    if (side !== null && next !== side) out.push({ at: k, to: next })
    side = next
  }
  return out
}

/** Every cut runs forward and starts after the one before it ends. */
export const cutsInOrder = (cuts: readonly Span[]) =>
  cuts.every(([s, e], i) => e - s > 0.001 && (i === 0 || s >= cuts[i - 1][1]))

const overlapOf = ([a, b]: Span, [s, e]: Span) => Math.min(b, e) - Math.max(a, s)

/**
 * Move one seam onto the pause between the episode's words and the ad's.
 *
 * - `edge`: "start" is where the ad begins, "end" where the episode resumes
 * - `boundary`: the cue boundary detectAdCuts gave
 * - `words`: whisper's words around it; `end` is `t_dtw`
 * - `silence`: quietest level first
 */
export function alignSeam(
  {
    edge,
    boundary,
    words,
    inEpisode,
    silence,
  }: {
    edge: "start" | "end"
    boundary: number
    words: readonly SeamWord[]
    inEpisode: readonly boolean[]
    silence: readonly SilenceLevel[]
  },
  options: Partial<typeof SEAM_DEFAULTS> = {},
): AlignedSeam {
  const { confirmWords, pullIntoSilence } = { ...SEAM_DEFAULTS, ...options }
  if (!words.length) return { at: null, reason: "whisper heard no words around it" }
  const to = edge === "start" ? "ad" : "episode"
  const distance = ([a, b]: Span) => (boundary < a ? a - boundary : boundary > b ? boundary - b : 0)
  const gaps = sideChanges(inEpisode, confirmWords)
    .filter(c => c.to === to && c.at > 0)
    .map((c): { gap: Span; between: [string, string] } => ({
      gap: [words[c.at - 1].end, words[c.at].end],
      between: [words[c.at - 1].text, words[c.at].text],
    }))
    .sort((x, y) => distance(x.gap) - distance(y.gap))
  if (!gaps.length)
    return {
      at: null,
      reason: `no change from ${edge === "start" ? "episode to ad" : "ad to episode"} in the words around it`,
    }

  const { gap, between } = gaps[0]
  for (const { level, ranges } of silence) {
    const best = ranges.filter(r => overlapOf(gap, r) > 0).sort((x, y) => overlapOf(gap, y) - overlapOf(gap, x))[0]
    if (!best) continue
    const middle = (best[0] + best[1]) / 2
    const raw =
      edge === "start" ? Math.max(best[1] - pullIntoSilence, middle) : Math.min(best[0] + pullIntoSilence, middle)
    const at = Math.min(Math.max(raw, gap[0]), gap[1])
    return { at: Number(at.toFixed(3)), gap, between, silence: best, level }
  }
  return {
    at: null,
    reason: `no silence between «${between[0]}» and «${between[1]}» (${gap[0].toFixed(2)}s–${gap[1].toFixed(2)}s)`,
  }
}

/** Whether each cue is inside a cut, judged by its midpoint — for cuts given by hand. */
export const adFlagsFromCuts = (cues: readonly Cue[], cuts: readonly Span[]) =>
  cues.map(c => {
    const middle = (c.start + c.end) / 2
    return cuts.some(([s, e]) => middle > s && middle < e)
  })

/** Pull a range's ends out of any cut they fall in; null when nothing is left. */
export function clampToCuts(start: number, end: number, cuts: readonly Span[]): Span | null {
  let s = start
  let e = end
  for (const [cs, ce] of cuts) {
    if (s >= cs && s < ce) s = ce
    if (e > cs && e <= ce) e = cs
  }
  return e - s > 0.001 ? [s, e] : null
}

const EDGE = 0.001
const DROPPED_FOUND_ABOVE = 0.6

/**
 * Captions for a trimmed episode. Episode cues and ad cues are split into sentences apart, so no line
 * mixes the two; every episode line is kept, with its ends pulled onto the seam, and every ad line
 * dropped. The lines either side of a cut meet at it.
 *
 * `cues` are on the delivered timeline, `isAd` has one flag per cue, and when `masterVtt` is given,
 * lines it disagrees with come back as warnings. `kept` is on the delivered timeline, `sentences`
 * the same lines on the trimmed one.
 */
export function cutSentences(
  cues: readonly Cue[],
  isAd: readonly boolean[],
  cuts: readonly Span[],
  masterVtt: string | null = null,
): { kept: Sentence[]; sentences: Sentence[]; dropped: number; warnings: string[] } {
  const sorted = [...cuts].sort((a, b) => a[0] - b[0])
  const groups: { ad: boolean; cues: Cue[] }[] = []
  cues.forEach((cue, i) => {
    const last = groups.at(-1)
    if (last && last.ad === isAd[i]) last.cues.push(cue)
    else groups.push({ ad: isAd[i], cues: [cue] })
  })

  const kept: Cue[] = []
  const dropped: Cue[] = []
  const warnings: string[] = []
  for (const group of groups)
    for (const s of cuesToSentences(group.cues)) {
      const line = { start: timestampToSeconds(s.startTime), end: timestampToSeconds(s.endTime), text: s.text }
      if (group.ad) {
        dropped.push(line)
        continue
      }
      const untouched = sorted.every(([cs, ce]) => line.end <= cs || line.start >= ce)
      const clamped: Span | null = untouched ? [line.start, line.end] : clampToCuts(line.start, line.end, sorted)
      if (!clamped) {
        dropped.push(line)
        warnings.push(`Episode line lies wholly inside a cut and was dropped: «${line.text}»`)
        continue
      }
      kept.push({ start: clamped[0], end: clamped[1], text: line.text })
    }

  sorted.forEach(([cs, ce], i) => {
    const across = kept.find(k => k.start < cs - EDGE && k.end > ce + EDGE)
    if (across) {
      warnings.push(`Episode line spans a whole cut, so it still holds what was cut: «${across.text}»`)
      return
    }
    const before = kept.findLast(k => k.end <= cs + EDGE)
    const after = kept.find(k => k.start >= ce - EDGE)
    if (before && (i === 0 || before.end >= sorted[i - 1][1] - EDGE)) before.end = cs
    if (after && (i === sorted.length - 1 || after.start <= sorted[i + 1][0] + EDGE)) after.start = ce
  })

  if (masterVtt) {
    const set = new Set(trigramsOf(masterWordsOf(masterVtt)))
    for (const line of dropped) {
      const score = containment(line.text, set)
      if (score !== null && score >= DROPPED_FOUND_ABOVE)
        warnings.push(`Dropped a line the publisher transcript has (${score.toFixed(2)}): «${line.text}»`)
    }
    for (const line of kept) {
      const score = containment(line.text, set)
      if (score !== null && score < DEFAULTS.enterAdBelow)
        warnings.push(`Kept a line the publisher transcript lacks (${score.toFixed(2)}): «${line.text}»`)
    }
  }

  const format = (start: number, end: number, text: string): Sentence => ({
    startTime: secondsToTimestamp(start),
    endTime: secondsToTimestamp(end),
    text,
  })
  return {
    kept: kept.map(k => format(k.start, k.end, k.text)),
    sentences: kept.map(k => format(shiftSeconds(k.start, sorted)!, shiftSeconds(k.end, sorted)!, k.text)),
    dropped: dropped.length,
    warnings,
  }
}
