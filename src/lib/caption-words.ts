import { isRecord } from "../../shared/guards.ts"

/**
 * Rendering a caption sentence as individually-timed words.
 *
 * The times come from `index.words.json`, which `scripts/words.mjs` writes: keyed by the English
 * sentence exactly like `index.zh.json`, one integer per whitespace-separated word, in milliseconds
 * **from that sentence's own start**. Relative rather than absolute so that a trim — which shifts
 * every timestamp in index.csv by a constant — leaves them correct.
 *
 * Everything here degrades to nothing. A missing file, a sentence with no entry, or an entry whose
 * length disagrees with the words on screen all return null, and the row renders the single plain
 * span it always did.
 */

export interface WordTimings {
  whisperModel?: string
  /** Sentence text → milliseconds from that sentence's start, one per word. */
  words: Record<string, number[]>
  repeats?: Record<string, (number[] | null)[]>
}

export interface CaptionPart {
  text: string
  /** null for the whitespace between two words: it carries no glyphs, so it is rendered bare. */
  spoken: boolean | null
}

const isGap = (part: string) => /^\s+$/.test(part)

/**
 * How many of a sentence's words have started by `elapsedMs`.
 *
 * Exists separately from `timedCaption` so the frame loop that drives the sweep can ask "has
 * anything changed?" without building an array sixty times a second — it re-renders only when this
 * number moves, which is about three times a second at ordinary speaking rates.
 *
 * Offsets are non-decreasing, so this is a count of the leading run. Words that share an offset —
 * normal, since an unmatched word inherits its neighbour's time — light together.
 */
export function spokenWordCount(offsets: number[], elapsedMs: number): number {
  let count = 0
  while (count < offsets.length && elapsedMs >= offsets[count]) count++
  return count
}

/**
 * `index.words.json` as fetched, or not this shape at all.
 *
 * Deep rather than shallow on purpose. A non-number offset would not throw — it would compare false
 * forever and leave those words permanently dark, which reads as a highlighting bug rather than as a
 * bad file. Rejecting the file outright falls back to whole-sentence highlighting instead, which is
 * a state the reader already understands.
 */
const isOffsets = (offsets: unknown) =>
  Array.isArray(offsets) && offsets.every(ms => typeof ms === "number" && Number.isFinite(ms))

export function isWordTimings(value: unknown): value is WordTimings {
  if (!value || typeof value !== "object") return false
  const { words, repeats } = value as { words?: unknown; repeats?: unknown }
  if (!isRecord(words) || !Object.values(words).every(isOffsets)) return false
  if (repeats === undefined) return true
  return (
    isRecord(repeats) &&
    Object.values(repeats).every(list => Array.isArray(list) && list.every(item => item === null || isOffsets(item)))
  )
}

export function offsetsByRow(timings: WordTimings | null, rows: { text: string }[]): (number[] | null)[] {
  const counts = new Map<string, number>()
  for (const { text } of rows) counts.set(text, (counts.get(text) ?? 0) + 1)
  const seen = new Map<string, number>()
  return rows.map(({ text }) => {
    const k = seen.get(text) ?? 0
    seen.set(text, k + 1)
    if (counts.get(text) === 1) return timings?.words[text] ?? null
    const repeats = timings?.repeats?.[text]
    return repeats && repeats.length === counts.get(text) ? (repeats[k] ?? null) : null
  })
}

/**
 * Split a sentence into rendered parts, each marked as spoken or not at `elapsedMs`.
 *
 * @returns null when the sentence cannot be timed — the caller renders it whole.
 *
 * Two properties the caller depends on:
 *
 * - **Rejoining every part's text reproduces the sentence byte for byte.** The whitespace is kept as
 *   parts rather than regenerated, so what a reader copies out of a caption is the caption as written;
 *   a rebuilt space would change it and nothing else would notice.
 * - **Offsets are zipped onto words positionally**, so a length disagreement is not a mismatch to
 *   patch over — it would light the wrong words. That is why it returns null instead.
 */
export function timedCaption(
  text: string,
  offsets: number[] | null | undefined,
  elapsedMs: number,
): CaptionPart[] | null {
  if (!offsets) return null

  const parts = text.split(/(\s+)/).filter(Boolean)
  if (parts.filter(part => !isGap(part)).length !== offsets.length) return null

  // One shared definition of "how many are spoken", so the frame loop's change test and what
  // actually renders can never disagree about where the boundary is.
  const spoken = spokenWordCount(offsets, elapsedMs)
  let word = 0
  return parts.map(part => (isGap(part) ? { text: part, spoken: null } : { text: part, spoken: word++ < spoken }))
}
