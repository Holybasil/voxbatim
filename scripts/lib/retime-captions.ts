/**
 * Moving index.csv's caption boundaries onto measured word times. Pure — no network, no filesystem.
 *
 * **Sentence text is never touched, only its timestamps.** That is what makes this safe to run on
 * shipped content: units and index.zh.json are both keyed by the English sentence, so neither
 * notices. Re-splitting would orphan every saved expression; this cannot.
 *
 * Why it is needed: `vtt-to-sentences.ts` places a boundary by interpolating character offsets
 * inside a whisper cue, which drifts from the audio. Measured on on-point-on-brand, **21 of 263
 * lines (8%) had words timed past their own end**, worst case 1.52s and five words — and a word
 * past its line's end can never light, because the line stops being current first. Sentence-level
 * highlighting could not show that: a line that turns white 2s early looks no different when the
 * whole line is one colour. Word timings are the first thing precise enough to expose it.
 *
 * The rule is simple and needs only word *starts*:
 *
 * - a line starts on its own first word
 * - a line ends where the next one starts, so there are **no gaps at all**
 *
 * That second half is the existing house rule for a real pause — "give them a shared instant rather
 * than a gap, so the highlight simply stays on the earlier line" — applied everywhere rather than
 * by hand. It also means the gap-skip path stops firing on this episode, because there is nothing
 * left to skip.
 */
import { DEFAULTS as ALIGN } from "./align-words.ts"
import type { Sentence } from "./vtt-to-sentences.ts"
import { secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

export const DEFAULTS = {
  /** Floor on a line's length, so a repaired one never collapses to nothing. */
  minLineSeconds: 0.2,
  /** How far the final line runs past its last word — nothing follows it to end against. */
  tailSeconds: 0.4,
}

export interface Move {
  index: number
  deltaMs: number
  from: string
  to: string
  text: string
}

/**
 * @param perRow offsets in ms from each line's **current** start, one entry per line
 */
export function retimeCaptions(
  sentences: Sentence[],
  perRow: (number[] | null)[],
  options: Partial<typeof DEFAULTS> = {},
): { sentences: Sentence[]; offsets: (number[] | null)[]; moves: Move[]; warnings: string[] } {
  const { minLineSeconds, tailSeconds } = { ...DEFAULTS, ...options }
  const warnings: string[] = []
  if (!sentences.length) return { sentences: [], offsets: [], moves: [], warnings }

  const oldStarts = sentences.map(s => timestampToSeconds(s.startTime))
  const oldEnds = sentences.map(s => timestampToSeconds(s.endTime))

  // Word times as absolute seconds. Null for a sentence the alignment declined — it has nothing of
  // its own to be placed by, so it keeps its old start and is fenced in by its neighbours below.
  const absolute = sentences.map((s, i) => {
    const offsets = perRow[i]
    return offsets?.length ? offsets.map(ms => oldStarts[i] + ms / 1000) : null
  })

  const starts = sentences.map((s, i) => (absolute[i] ? absolute[i][0] : oldStarts[i]))

  for (let i = starts.length - 2; i >= 0; i--) {
    if (absolute[i] || starts[i] <= starts[i + 1] - minLineSeconds) continue
    starts[i] = starts[i + 1] - Math.max(minLineSeconds, oldEnds[i] - oldStarts[i])
  }

  /*
   * Two floors, both required.
   *
   * Strictly increasing is obvious. The other is not: a line may not begin before the previous
   * line's last word, or that word is on screen only after its own line has stopped being current —
   * which is the exact defect this module exists to remove, reintroduced by the repair.
   */
  for (let i = 1; i < starts.length; i++) {
    const previousLastWord = absolute[i - 1]?.at(-1) ?? -Infinity
    const floor = Math.max(starts[i - 1] + minLineSeconds, previousLastWord + minLineSeconds)
    if (starts[i] < floor) starts[i] = floor
  }

  const ends = starts.map((start, i) => {
    if (i + 1 < starts.length) return starts[i + 1]
    // Nothing follows the last line, so it ends against its own final word instead.
    return Math.max(oldEnds[i], (absolute[i]?.at(-1) ?? start) + tailSeconds)
  })

  const retimed = sentences.map((s, i) => ({
    startTime: secondsToTimestamp(starts[i]),
    endTime: secondsToTimestamp(ends[i]),
    text: s.text,
  }))

  // Offsets are relative to their sentence's start, so moving the start means rebasing them. A
  // repaired start can land after its own first word, hence the clamp and the running maximum.
  const rebased = absolute.map((times, i) => {
    if (!times) return null
    let running = 0
    return times.map(time => {
      running = Math.max(running, Math.round((time - starts[i]) * 1000))
      return running
    })
  })

  const moves: Move[] = []
  for (const [i, s] of sentences.entries()) {
    const deltaMs = Math.round((starts[i] - oldStarts[i]) * 1000)
    if (deltaMs !== 0) moves.push({ index: i, deltaMs, from: s.startTime, to: retimed[i].startTime, text: s.text })
  }

  for (const [i, s] of retimed.entries()) {
    const duration = (ends[i] - starts[i]) * 1000
    if (duration <= 0) warnings.push(`line ${i + 1} has no duration after retiming`)
    const last = rebased[i]?.at(-1)
    if (last !== undefined && last > duration)
      warnings.push(`line ${i + 1}: last word at ${last}ms is past the line's ${duration.toFixed(0)}ms`)
  }

  return { sentences: retimed, offsets: rebased, moves, warnings }
}

export const normalize = (word: string) =>
  word
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, "")

const appleTokens = words => words.map(w => ({ start: w.start, word: normalize(w.text) })).filter(w => w.word)
export const spokenWords = (text: string) => text.split(/\s+/).map(normalize).filter(Boolean)

export function appleAgrees(text, newStart, words, { tolerance = 0.75, span = 3 } = {}) {
  const head = spokenWords(text).slice(0, span)
  if (!head.length) return false
  const apple = appleTokens(words)
  return apple.some(
    (w, i) => Math.abs(w.start - newStart) <= tolerance && head.every((h, k) => apple[i + k]?.word === h),
  )
}

export const LARGE_MOVE_SECONDS = 3

export const largeMoves = (moves, apple) =>
  moves
    .filter(m => Math.abs(m.deltaMs) > LARGE_MOVE_SECONDS * 1000)
    .map(m => ({
      ...m,
      apple: !apple ? "none" : appleAgrees(m.text, timestampToSeconds(m.to), apple) ? "agrees" : "disagrees",
    }))

function placeInApple(sentences, apple, { minWords = 3, span = 5, skip = [] as boolean[] } = {}) {
  const at: (number | null)[] = sentences.map((s, index) => {
    if (skip[index]) return null
    const spoken = spokenWords(s.text)
    if (spoken.length < minWords) return null
    const head = spoken.slice(0, span)
    const start = timestampToSeconds(s.startTime)
    const hits: number[] = []
    for (const [i, w] of apple.entries())
      if (Math.abs(w.start - start) <= ALIGN.cueSeconds && head.every((h, k) => apple[i + k]?.word === h)) hits.push(i)
    return hits.length === 1 ? hits[0] : null
  })
  const located = at.flatMap((k, index) =>
    k === null
      ? []
      : [
          {
            line: index + 1,
            startTime: sentences[index].startTime,
            deltaMs: Math.round((apple[k].start - timestampToSeconds(sentences[index].startTime)) * 1000),
            text: sentences[index].text,
          },
        ],
  )
  const spread = located.map(l => Math.abs(l.deltaMs)).sort((a, b) => a - b)
  return {
    at,
    located,
    summary: {
      lines: sentences.length,
      located: located.length,
      medianMs: spread.length ? spread[Math.floor(spread.length / 2)] : 0,
    },
  }
}

export function appleCheck(sentences, words, options: { minWords?: number; span?: number; skip?: boolean[] } = {}) {
  return placeInApple(sentences, appleTokens(words), options).summary
}

export const APPLE_REPORT_SECONDS = 3
const NEIGHBOUR_LINES = 5
const MATCH_SLACK_SECONDS = 1
const BODY_MIN_SHARE = 0.8
const BODY_EXTRA_WORDS = 3
const STACK_WORDS = 4
const STACK_SECONDS = 0.15
const HEAD_GAP_WORDS = 8
const HEAD_GAP_SECONDS = 3
const BACK_SECONDS = 0.05

function rightPlace(sentences, apple, at: (number | null)[], index: number) {
  const k = at[index]!
  const nearest = (step: number) => {
    for (let j = index + step, n = 0; n < NEIGHBOUR_LINES && j >= 0 && j < at.length; j += step, n++)
      if (at[j] !== null) return at[j]
    return null
  }
  const prev = nearest(-1)
  const next = nearest(1)
  if ((prev !== null && prev >= k) || (next !== null && next <= k)) return false
  const own = spokenWords(sentences[index].text)
  const head = ` ${own.slice(0, 5).join(" ")} `
  const appleStart = apple[k].start
  const elsewhere = sentences.some(
    (l, i) =>
      i !== index &&
      timestampToSeconds(l.startTime) - MATCH_SLACK_SECONDS <= appleStart &&
      appleStart <= timestampToSeconds(l.endTime) + MATCH_SLACK_SECONDS &&
      ` ${spokenWords(l.text).join(" ")} `.includes(head),
  )
  if (elsewhere) return false
  const after = new Set(apple.slice(k, k + own.length + BODY_EXTRA_WORDS).map(w => w.word))
  return Math.round((own.filter(t => after.has(t)).length / own.length) * 100) / 100 >= BODY_MIN_SHARE
}

function appleContinuous(apple, k: number, ownLength: number) {
  const window = apple.slice(Math.max(0, k - 5), k + 11)
  for (let j = 0; j + STACK_WORDS - 1 < window.length; j++)
    if (window[j + STACK_WORDS - 1].start - window[j].start < STACK_SECONDS) return false
  for (let j = 1; j < window.length; j++) if (window[j].start < window[j - 1].start - BACK_SECONDS) return false
  for (let j = k + 1; j < k + Math.min(ownLength, HEAD_GAP_WORDS) && j < apple.length; j++)
    if (apple[j].start - apple[j - 1].start > HEAD_GAP_SECONDS) return false
  return true
}

export function appleOff(sentences, words, { skip = [] as boolean[] } = {}) {
  const apple = appleTokens(words)
  const { at, located, summary } = placeInApple(sentences, apple, { skip })
  return {
    ...summary,
    off: located.filter(
      l =>
        Math.abs(l.deltaMs) >= APPLE_REPORT_SECONDS * 1000 &&
        rightPlace(sentences, apple, at, l.line - 1) &&
        appleContinuous(apple, at[l.line - 1]!, spokenWords(l.text).length),
    ),
  }
}

export const largeMoveLine = m =>
  `   over ${LARGE_MOVE_SECONDS}s: line ${m.index + 1} ${m.deltaMs > 0 ? "+" : ""}${m.deltaMs}ms ${m.from} → ${m.to} apple=${m.apple} ${JSON.stringify(m.text)}`
