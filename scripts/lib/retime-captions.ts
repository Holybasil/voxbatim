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

const normalize = word =>
  word
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, "")

export function appleAgrees(text, newStart, words, { tolerance = 0.75, span = 3 } = {}) {
  const head = text.split(/\s+/).map(normalize).filter(Boolean).slice(0, span)
  if (!head.length) return false
  const apple = words.map(w => ({ start: w.start, word: normalize(w.text) })).filter(w => w.word)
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

export const APPLE_OFF_SECONDS = 1

export function appleCheck(sentences, words, { minWords = 3, span = 5, skip = [] as boolean[] } = {}) {
  const apple = words.map(w => ({ start: w.start, word: normalize(w.text) })).filter(w => w.word)
  const located: { line: number; startTime: string; deltaMs: number; text: string }[] = []
  for (const [index, s] of sentences.entries()) {
    if (skip[index]) continue
    const spoken = s.text.split(/\s+/).map(normalize).filter(Boolean)
    if (spoken.length < minWords) continue
    const head = spoken.slice(0, span)
    const start = timestampToSeconds(s.startTime)
    const hits = apple.filter(
      (w, i) => Math.abs(w.start - start) <= ALIGN.cueSeconds && head.every((h, k) => apple[i + k]?.word === h),
    )
    if (hits.length !== 1) continue
    located.push({
      line: index + 1,
      startTime: s.startTime,
      deltaMs: Math.round((hits[0].start - start) * 1000),
      text: s.text,
    })
  }
  const spread = located.map(l => Math.abs(l.deltaMs)).sort((a, b) => a - b)
  return {
    lines: sentences.length,
    located: located.length,
    medianMs: spread.length ? spread[Math.floor(spread.length / 2)] : 0,
    off: located.filter(l => Math.abs(l.deltaMs) > APPLE_OFF_SECONDS * 1000),
  }
}

export const largeMoveLine = m =>
  `   over ${LARGE_MOVE_SECONDS}s: line ${m.index + 1} ${m.deltaMs > 0 ? "+" : ""}${m.deltaMs}ms ${m.from} → ${m.to} apple=${m.apple} ${JSON.stringify(m.text)}`
