/**
 * Aligning a fresh word-level transcript onto the sentences already in index.csv.
 *
 * Pure — no network, no filesystem, same rule vtt-to-sentences.ts follows.
 *
 * **This exists so word timestamps can be added without re-splitting sentences.** A re-split changes
 * `Unit.sentenceText`, which is the anchor every saved expression hangs off; translations regenerate,
 * units never do. So the new transcript is aligned onto the old sentences instead, and the two are
 * allowed to disagree: matching is on lowercase alphanumerics only, which makes punctuation, casing
 * and sentence boundaries free. Measured on a 3-minute slice, two whisper runs of the same audio
 * differ by 20 word lines in ~620 raw and 8 once normalised — 1.3%, an ordinary sequence alignment.
 *
 * Output is milliseconds **from each sentence's own start**, one integer per whitespace token. See
 * CLAUDE.md's data contract for why relative rather than absolute.
 */
import { FILLERS, spelledAlike } from "./transcript-diff.ts"
import type { Sentence } from "./vtt-to-sentences.ts"
import { timestampToSeconds } from "./vtt-to-sentences.ts"
import { MAX_WORD_SECONDS } from "./whisper-words.ts"

export const DEFAULTS = {
  /** Consecutive matching tokens required to re-sync after a divergence. One would re-sync on "the". */
  anchorRun: 3,
  /** First search radius, in tokens. Divergences are local — a substitution or a dropped word. */
  window: 24,
  /** Second attempt, for the rare structural difference. Past this, the two are not the same audio. */
  wideWindow: 240,
  /** Below this share of matched tokens a sentence is dropped rather than half-timed. */
  minSentenceMatch: 0.6,
  /**
   * How far outside its own [start, end] a matched word may fall before the sentence counts as displaced.
   *
   * Deliberately wide. index.csv's boundaries are interpolated by character offset within a cue and
   * are known to be about a second out — a full align.ts run on the 80-minute episode proposed
   * moving 495 of 684 switch points by a mean of 1.13s. A tight window would therefore police the
   * CSV's own imprecision. What this is for is catching a run that landed on a *different timeline*,
   * which is wrong by minutes, not by seconds.
   */
  timeTolerance: 3,
  cueSeconds: 30,
  /** Below this share of accepted sentences, write nothing at all. */
  minEpisodeCoverage: 0.9,
  headMin: MAX_WORD_SECONDS,
  fuzzyGaps: false,
}

interface CsvToken {
  norm: string
  time: number | undefined
  at: number
  src?: number
}

interface WordSpan {
  start: number
  end: number
}

export interface Opening {
  firstMatched: boolean
  prevMatched: boolean
  rawMs: number
}

interface Closing {
  heard: (WordSpan | null)[]
  gaps: { from: number; to: number; heard: WordSpan[] | null }[]
  next: number | null
}

export interface Head {
  index: number
  rawMs: number
  trusted: boolean
  prevMatched: boolean
}

interface Declined {
  index: number
  reason: string
  hits: number
  matchable: number
}

interface Candidate {
  index: number
  tokens: CsvToken[]
  start: number
  end: number
  hits: number
  matchable: number
  displaced: number
}

interface AlignResult {
  ok: boolean
  offsets: (number[] | null)[]
  lines: (Opening | null)[]
  closings: (Closing | null)[]
  declined: Declined[]
  heads: Head[]
  stats: {
    sentences: number
    accepted: number
    tokens: number
    matched: number
    sourceWords: number
    repeated?: number
    repeatedLines?: number
    coverage?: number
  }
  warnings: string[]
}

function matchedBefore(csv, at) {
  let k = at - 1
  while (k >= 0 && !csv[k].norm) k--
  return csv[k]?.time !== undefined
}

function headOf(csv, tokens, index, start, headMin) {
  const first = tokens.find(t => t.time !== undefined)
  const rawMs = Math.round((first.time - start) * 1000)
  if (rawMs >= 0) return null
  const prevMatched = matchedBefore(csv, first.at)
  return { index, rawMs, trusted: prevMatched && -rawMs >= headMin * 1000, prevMatched }
}

function openingOf(csv, tokens, start) {
  const first = tokens.find(t => t.time !== undefined)
  return {
    firstMatched: tokens.find(t => t.norm) === first,
    prevMatched: matchedBefore(csv, tokens[0].at),
    rawMs: Math.round((first.time - start) * 1000),
  }
}

const firstSrc = (tokens, from = 0) => tokens.slice(from).find(t => t.src !== undefined)?.src
const lastSrc = (tokens, to = tokens.length) => tokens.slice(0, to).findLast(t => t.src !== undefined)?.src

const matchedShare = tokens => {
  const matchable = tokens.filter(t => t.norm)
  return matchable.length ? tokens.filter(t => t.time !== undefined).length / matchable.length : 0
}

function fuzzyGapPass(perSentence, source, isRepeated, minSentenceMatch) {
  const clears = tokens => matchedShare(tokens) >= minSentenceMatch
  for (const [index, tokens] of perSentence.entries()) {
    const prev = perSentence[index - 1]
    const next = perSentence[index + 1]
    if (!prev || !next || isRepeated(index) || clears(tokens) || !clears(prev) || !clears(next)) continue
    const left = lastSrc(prev)
    const right = firstSrc(next)
    if (left === undefined || right === undefined) continue

    let k = left + 1
    let first: { at: number; src: number } | null = null
    for (const [at, token] of tokens.entries()) {
      if (token.src !== undefined) {
        k = token.src + 1
        continue
      }
      if (!token.norm || FILLERS.has(token.norm)) continue
      const limit = firstSrc(tokens, at + 1) ?? right
      let m = k
      while (m < limit && !spelledAlike(token.norm, source[m].norm)) m++
      if (m >= limit) continue
      token.time = source[m].start
      token.src = m
      first ??= { at, src: m }
      k = m + 1
    }
    if (!first) continue
    const before = tokens.slice(0, first.at).findLast(t => t.norm)
    const heard = first.src - 1
    if (before && before.src === undefined && heard > (lastSrc(tokens, first.at) ?? left)) {
      before.time = source[heard].start
      before.src = heard
    }
  }
}

function closingOf(tokens, nextTokens, source) {
  const opener = nextTokens?.find(t => t.norm && !FILLERS.has(t.norm))
  const between = (left, right) =>
    left === undefined || right === undefined
      ? null
      : source
          .slice(left + 1, right)
          .filter(w => !FILLERS.has(w.norm))
          .map(w => ({ start: w.start, end: w.end }))
  const gaps: Closing["gaps"] = []
  for (let k = 0; k < tokens.length; k++) {
    if (!tokens[k].norm || tokens[k].src !== undefined) continue
    let to = k
    for (let m = k + 1; m < tokens.length && tokens[m].src === undefined; m++) if (tokens[m].norm) to = m
    const left = lastSrc(tokens, k)
    const right = to + 1 < tokens.length ? firstSrc(tokens, to + 1) : opener?.src
    gaps.push({ from: k, to, heard: between(left, right) })
    k = to
  }
  return {
    heard: tokens.map(t => (t.src === undefined ? null : { start: source[t.src].start, end: source[t.src].end })),
    gaps,
    next: opener?.time ?? null,
  }
}

/**
 * A sentence's words, exactly as the caption row splits them.
 *
 * The renderer uses `split(/(\s+)/)` so it can keep the whitespace as text nodes; the word parts of
 * that are these. A line's offset count must equal this, or the row falls back to whole-sentence
 * highlighting — one offset per token is the whole runtime contract, and it means the front end
 * never does any string matching.
 */
export const splitWords = text => text.split(/\s+/).filter(Boolean)

/** Lowercase alphanumerics. Everything the two runs are allowed to disagree about lives outside this. */
const normalise = word => word.toLowerCase().replace(/[^a-z0-9]/g, "")

/** Do `k` matchable CSV tokens from `i` match `k` source words from `j`, in order? */
function anchorAt(csv, i, source, j, k) {
  let a = i
  let b = j
  let hits = 0
  while (hits < k) {
    if (a >= csv.length || b >= source.length) return false
    if (!csv[a].norm) {
      a++
      continue
    }
    if (csv[a].norm !== source[b].norm) {
      if (FILLERS.has(csv[a].norm)) {
        a++
        continue
      }
      if (FILLERS.has(source[b].norm)) {
        b++
        continue
      }
      return false
    }
    a++
    b++
    hits++
  }
  return true
}

/**
 * The nearest re-sync point within `radius` of both cursors, nearest first.
 *
 * `d` is the combined distance, so a substitution (1,1) is found before a five-word detour. The run
 * length is clamped near the end of either sequence, where fewer than `anchorRun` tokens remain.
 */
function findAnchor(csv, i, source, j, radius, anchorRun) {
  for (let d = 1; d <= 2 * radius; d++) {
    for (let di = Math.max(0, d - radius); di <= Math.min(d, radius); di++) {
      const dj = d - di
      const a = i + di
      const b = j + dj
      if (a >= csv.length || b >= source.length) continue
      const run = Math.min(anchorRun, csv.length - a, source.length - b)
      if (run > 0 && anchorAt(csv, a, source, b, run)) return { i: a, j: b }
    }
  }
  return null
}

/**
 * @param words word-level transcript, seconds, same timeline
 */
export function alignWords(
  sentences: Sentence[],
  words: { text: string; start: number; end?: number }[],
  options: Partial<typeof DEFAULTS> = {},
): AlignResult {
  const {
    anchorRun,
    window,
    wideWindow,
    minSentenceMatch,
    timeTolerance,
    cueSeconds,
    minEpisodeCoverage,
    headMin,
    fuzzyGaps,
  } = {
    ...DEFAULTS,
    ...options,
  }
  const warnings: string[] = []

  // One flat token stream, with each token remembering which sentence it belongs to. Alignment is a
  // single pass over the whole episode: sentence boundaries are exactly what the two runs disagree
  // about, so they must not be allowed to constrain it.
  const csv: CsvToken[] = []
  const perSentence = sentences.map(s =>
    splitWords(s.text).map(word => {
      const token: CsvToken = { norm: normalise(word), time: undefined, at: csv.length }
      csv.push(token)
      return token
    }),
  )
  const source = words.map(w => ({ norm: normalise(w.text), start: w.start, end: w.end })).filter(w => w.norm)

  let aborted = false
  let i = 0
  let j = 0
  while (i < csv.length && j < source.length) {
    if (!csv[i].norm) {
      // Punctuation-only token ("—"). It can never match, and it still gets an offset below.
      i++
      continue
    }
    if (csv[i].norm === source[j].norm) {
      csv[i].time = source[j].start
      csv[i].src = j
      i++
      j++
      continue
    }
    if (FILLERS.has(csv[i].norm)) {
      i++
      continue
    }
    if (FILLERS.has(source[j].norm)) {
      j++
      continue
    }
    const anchor =
      findAnchor(csv, i, source, j, window, anchorRun) ?? findAnchor(csv, i, source, j, wideWindow, anchorRun)
    if (anchor) {
      // Everything skipped on the CSV side stays unmatched and inherits; everything skipped on the
      // source side is simply dropped.
      i = anchor.i
      j = anchor.j
      continue
    }
    /*
     * No re-sync. With plenty left on both sides this is not a divergence, it is a different
     * recording — abandon rather than emit times for whatever happened to line up before it.
     * Near the end of either sequence, stop and let the sentence-level checks judge the tail.
     */
    if (csv.length - i > wideWindow && source.length - j > wideWindow) aborted = true
    break
  }

  if (aborted) {
    warnings.push(
      `could not re-sync the two transcripts at word ${i} of ${csv.length}; abandoned without writing anything`,
    )
    return {
      ok: false,
      offsets: sentences.map(() => null),
      lines: sentences.map(() => null),
      closings: sentences.map(() => null),
      declined: [],
      heads: [],
      stats: { sentences: sentences.length, accepted: 0, tokens: csv.length, matched: 0, sourceWords: source.length },
      warnings,
    }
  }

  const occurrences = new Map()
  for (const s of sentences) occurrences.set(s.text, (occurrences.get(s.text) ?? 0) + 1)
  const isRepeated = index => occurrences.get(sentences[index].text) > 1
  const repeatedLines = sentences.filter((_, index) => isRepeated(index)).length

  if (fuzzyGaps) fuzzyGapPass(perSentence, source, isRepeated, minSentenceMatch)

  const out: (number[] | null)[] = sentences.map(() => null)
  const lines: (Opening | null)[] = sentences.map(() => null)
  const closings: (Closing | null)[] = sentences.map(() => null)
  const declined: Declined[] = []
  let accepted = 0
  let matched = 0
  let repeated = 0

  const candidates: Candidate[] = []
  for (const [index, tokens] of perSentence.entries()) {
    const sentence = sentences[index]
    const matchable = tokens.filter(t => t.norm)
    const hits = tokens.filter(t => t.time !== undefined)
    matched += hits.length
    const decline = reason => declined.push({ index, reason, hits: hits.length, matchable: matchable.length })

    if (!tokens.length || !matchable.length) {
      decline("no-words")
      continue
    }
    if (matchedShare(tokens) < minSentenceMatch) {
      decline("low-match")
      continue
    }
    const start = timestampToSeconds(sentence.startTime)
    const end = timestampToSeconds(sentence.endTime)
    const displaced = Math.max(0, ...hits.map(t => Math.max(start - t.time!, t.time! - end)))
    candidates.push({ index, tokens, start, end, hits: hits.length, matchable: matchable.length, displaced })
  }

  const runs: Candidate[][] = []
  for (const [k, c] of candidates.entries()) {
    if (c.displaced <= timeTolerance) continue
    if (candidates[k - 1]?.displaced > timeTolerance) runs.at(-1)!.push(c)
    else runs.push([c])
  }
  // The wrong-timeline detector. On a global misalignment every sentence fails this and the
  // coverage floor below then refuses the whole file, which is the intended outcome.
  const outOfWindow = new Set([
    ...runs.filter(run => run.at(-1)!.end - run[0].start > cueSeconds).flat(),
    ...candidates.filter(c => c.displaced > cueSeconds),
  ])

  const heads: Head[] = []
  for (const c of candidates) {
    const { index, tokens, start, hits, matchable } = c
    if (outOfWindow.has(c)) {
      declined.push({ index, reason: "out-of-window", hits, matchable })
      continue
    }

    const head = headOf(csv, tokens, index, start, headMin)
    if (head) heads.push(head)

    /*
     * Unmatched tokens inherit the last offset rather than being skipped: the contract is one
     * integer per whitespace token, and a word with no time of its own simply lights with the word
     * before it. Math.max keeps the sequence non-decreasing. A sentence whose first words aligned
     * before its own start is held at 0 unless `headOf` trusts them; trusted, the offsets open
     * negative and `retime.ts` moves the start back onto them.
     */
    const offsets: number[] = []
    let running = head?.trusted ? head.rawMs : 0
    for (const token of tokens) {
      if (token.time !== undefined) running = Math.max(running, Math.round((token.time - start) * 1000))
      offsets.push(running)
    }

    out[index] = offsets
    lines[index] = openingOf(csv, tokens, start)
    closings[index] = closingOf(tokens, perSentence[index + 1], source)
    if (isRepeated(index)) repeated++
    else accepted++
  }
  declined.sort((a, b) => a.index - b.index)

  /*
   * Repeated lines must not count against the coverage floor — otherwise an interview full of
   * "Yeah." fails a check meant to detect a wrong timeline.
   */
  const eligible = sentences.length - repeatedLines
  const coverage = eligible > 0 ? accepted / eligible : 0
  const stats = {
    sentences: sentences.length,
    accepted,
    tokens: csv.length,
    matched,
    sourceWords: source.length,
    repeated,
    repeatedLines,
    coverage,
  }

  if (!sentences.length) warnings.push("no sentences to align against")
  else if (!source.length) warnings.push("the word transcript is empty")
  else if (coverage < minEpisodeCoverage)
    warnings.push(
      `coverage ${(coverage * 100).toFixed(1)}% is below the ${(minEpisodeCoverage * 100).toFixed(0)}% floor ` +
        `(${accepted} of ${eligible} eligible sentences); writing nothing`,
    )

  return { ok: warnings.length === 0, offsets: out, lines, closings, declined, heads, stats, warnings }
}
