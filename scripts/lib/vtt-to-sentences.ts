/**
 * VTT → sentence-level caption segments. Pure — no network, no filesystem.
 *
 * - Neither source produces sentences: publisher caption cues are cut to screen width (measured
 *   ~3.5s each, ~1.8 cues per sentence), and whisper segments are cut to the decoding window
 * - Storing either directly means "clicking a line seeks into the middle of a sentence"
 * - This module normalizes both into sentences
 */
import type { Span } from "./silence.ts"

const SENTENCE_END = /[.?!…]["'’”)\]]*$/
const TITLE_END = /\b(?:Mr|Mrs|Ms|Dr|Prof)\.$/
const SENTENCE_SPLIT = /(?<=[.?!…]["'’”)\]]*)(?<!\b(?:Mr|Mrs|Ms|Dr|Prof)\.)\s+(?![a-z])/g

export const endsSentence = (text, next) =>
  SENTENCE_END.test(text.trim()) && !TITLE_END.test(text.trim()) && !/^[a-z]/.test(next ?? "")

/** Speaker prefix: 1–4 capitalized words + colon + whitespace, e.g. `Matt Abrahams: ` */
const SPEAKER_PREFIX = /^[A-Z][A-Za-z'’.-]*(?:\s+[A-Z][A-Za-z'’.-]*){0,3}:\s+/
/** WebVTT inline tags: <v Name>, </v>, <00:00:01.000>, <c.classname> */
const VTT_TAGS = /<\/?[^>]*>/g
const CUE_INDEX_LINE = /^\d+$/
const TIMESTAMP_LINE = /-->/

export interface Cue {
  start: number
  end: number
  text: string
}

export interface Sentence {
  startTime: string
  endTime: string
  text: string
}

type Segment = Cue & { from: number; to: number }

export const DEFAULTS = {
  /** Past this many characters with no sentence-ending punctuation, force a break at a word boundary
   *  (stops punctuation-free input from collapsing into one giant line). */
  maxChars: 600,
  /** Same, but past this many seconds. */
  maxSeconds: 45,
}

/** "00:01:23.456" | "01:23.456" → seconds */
export function timestampToSeconds(ts) {
  const parts = ts.trim().split(":")
  const seconds = Number.parseFloat(parts.pop())
  const minutes = Number.parseInt(parts.pop() ?? "0", 10)
  const hours = Number.parseInt(parts.pop() ?? "0", 10)
  return hours * 3600 + minutes * 60 + seconds
}

const rangeBound = s => (s.includes(":") ? timestampToSeconds(s) : Number.parseFloat(s))

/** "62-75" | "1:02-1:15" | "01:02.000-01:15.000" → [start, end] seconds, or null when unusable */
export function parseRange(raw): Span | null {
  const [s, e] = raw.split("-")
  const range: Span = [rangeBound(s), rangeBound(e)]
  return range.every(Number.isFinite) && range[1] > range[0] ? range : null
}

/** seconds → "HH:MM:SS.mmm" (the consumer's transToSeconds supports both formats by segment count) */
export function secondsToTimestamp(total) {
  const ms = Math.max(0, Math.round(total * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const pad = (n, w = 2) => String(n).padStart(w, "0")
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`
}

function cleanCueText(raw, keepSpeakers) {
  const untagged = raw.replace(VTT_TAGS, "")
  return (keepSpeakers ? untagged : untagged.replace(SPEAKER_PREFIX, "")).replace(/\s+/g, " ").trim()
}

/** VTT text → [{ start, end, text }] (seconds; cleaned; empty cues dropped) */
export function parseVtt(vttText, { keepSpeakers = false } = {}): Cue[] {
  const cues: Cue[] = []
  for (const block of vttText.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n").filter(l => l.trim())
    const timeLine = lines.find(l => TIMESTAMP_LINE.test(l))
    if (!timeLine) continue

    const [rawStart, rawRest] = timeLine.split("-->")
    // The end timestamp may be followed by cue settings (align:start, line:90%, …)
    const text = cleanCueText(
      lines.filter(l => !TIMESTAMP_LINE.test(l) && !CUE_INDEX_LINE.test(l.trim())).join(" "),
      keepSpeakers,
    )
    if (!text) continue

    const start = timestampToSeconds(rawStart)
    const end = timestampToSeconds(rawRest.trim().split(/\s+/)[0])
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    cues.push({ start, end, text })
  }
  return cues
}

/**
 * Join cues into one long string while keeping a character-position → time mapping.
 *
 * - Time is linearly interpolated by character offset *within* a cue, never across a gap between cues
 * - That way a sentence starting at a cue boundary gets exactly that cue.start
 */
function buildCharStream(cues: Cue[]) {
  let text = ""
  const segments: Segment[] = []
  for (const cue of cues) {
    if (text) text += " " // the separator belongs to the gap after one cue and before the next
    segments.push({ ...cue, from: text.length, to: text.length + cue.text.length })
    text += cue.text
  }
  return { text, segments }
}

function makeTimeLookup(segments: Segment[]) {
  return charIndex => {
    // segments are sorted ascending by `from`; binary search
    let lo = 0
    let hi = segments.length - 1
    let found = segments[0]
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const seg = segments[mid]
      if (charIndex < seg.from) {
        hi = mid - 1
      } else if (charIndex > seg.to) {
        found = seg
        lo = mid + 1
      } else {
        found = seg
        break
      }
    }
    const span = found.to - found.from
    if (span <= 0) return found.start
    const frac = Math.min(1, Math.max(0, (charIndex - found.from) / span))
    return found.start + frac * (found.end - found.start)
  }
}

/** Last split point within [from, to) that stays under the limit; -1 when there is none. */
function lastSplitBefore(text, from, to, splitter) {
  let best = -1
  splitter.lastIndex = 0
  for (const m of text.slice(from, to).matchAll(splitter)) {
    best = from + m.index + m[0].length
  }
  return best
}

export const vttToSentences = (vttText: string, options: Partial<typeof DEFAULTS> = {}): Sentence[] =>
  cuesToSentences(parseVtt(vttText), options)

export function cuesToSentences(cues: Cue[], options: Partial<typeof DEFAULTS> = {}): Sentence[] {
  const { maxChars, maxSeconds } = { ...DEFAULTS, ...options }
  if (!cues.length) return []

  const { text, segments } = buildCharStream(cues)
  const timeAt = makeTimeLookup(segments)

  // All candidate sentence-end split points (character positions pointing at the next sentence's first char)
  const boundaries: number[] = []
  for (const m of text.matchAll(SENTENCE_SPLIT)) boundaries.push(m.index + m[0].length)
  boundaries.push(text.length)

  const spans: Sentence[] = []
  let start = 0
  let bi = 0
  while (start < text.length) {
    while (bi < boundaries.length && boundaries[bi] <= start) bi++
    let end = bi < boundaries.length ? boundaries[bi] : text.length

    // Fallback: no sentence-ending punctuation at all (whisper occasionally emits none) →
    // force a break at a word boundary
    const tooLong = end - start > maxChars || timeAt(end) - timeAt(start) > maxSeconds
    if (tooLong) {
      const forced = lastSplitBefore(text, start, start + maxChars, /\s+/g)
      if (forced > start) end = forced
    } else {
      bi++
    }

    const body = text.slice(start, end).trim()
    if (body)
      spans.push({ startTime: secondsToTimestamp(timeAt(start)), endTime: secondsToTimestamp(timeAt(end)), text: body })
    start = end
  }
  return spans
}

export { SENTENCE_END }
