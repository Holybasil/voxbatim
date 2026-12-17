/**
 * Where one saved sentence sits in its episode's audio.
 *
 * A saved unit stores text, never a timestamp — that is what keeps it working across a re-split, and
 * it is the rule the whole project follows. So playing one back means going to `index.csv` and
 * looking the sentence up by its own text, exactly as `Player` already does for `?sentence=`.
 *
 * Pure on purpose: the fetching lives in `episode-assets.ts`, so the lookup itself stays testable.
 *
 * The word "cue" is deliberately absent. In this repository a cue is a segment of a VTT file and
 * explicitly *not* a sentence — `vtt-to-sentences.mjs` exists to turn the former into the latter.
 * What plays here is a sentence.
 */
import { transToSeconds } from "@/utils"

/** One row of `index.csv`, after the header remap the episode page already does. */
export interface SentenceRow {
  startTime: string
  endTime: string
  text: string
}

export interface TranscriptSegment extends SentenceRow {
  /** Absent when the episode has no index.zh.json, or when this line was added after the last run. */
  zh?: string
}

export type SentenceWindow =
  | {
      ok: true
      index: number
      startSeconds: number
      endSeconds: number
      /**
       * The episode says this sentence more than once, so the row chosen is the first of several.
       *
       * Surfaced rather than hidden. Playing the first occurrence is a defensible guess; presenting
       * it as the only occurrence is not.
       */
      ambiguous: boolean
    }
  | { ok: false; reason: "missing" }

/**
 * Find the sentence in an episode's rows.
 *
 * Exact text match, the same key `index.zh.json` uses. No fuzzy matching:
 * a near-miss that plays the wrong line is worse than an honest "this is gone", because only the
 * second one can be acted on.
 *
 * `reason: "missing"` is the one state that disables the control. It means the saved sentence no
 * longer exists in the captions — the orphan case that is otherwise completely silent.
 */
export function findSentenceWindow(rows: SentenceRow[], sentenceText: string, n = 0): SentenceWindow {
  // A trailing newline in index.csv parses as an empty row, and transToSeconds(undefined) throws.
  // The fetch layer filters these too; guarding here as well keeps this function safe standalone.
  return windowOf(rows, text => text === sentenceText, n)
}

const startsWithWords = (text: string, start: string) => text === start || text.startsWith(`${start} `)

export function findSentenceByStart(rows: SentenceRow[], start: string, n = 0): SentenceWindow {
  return windowOf(rows, text => startsWithWords(text, start), n)
}

export const MIN_START_WORDS = 5

export function shortestStart(rows: SentenceRow[], index: number): { from: string; n: number } {
  const words = rows[index].text.split(" ")
  let candidates = timedIndexes(rows)
  for (let count = Math.min(MIN_START_WORDS, words.length); count <= words.length; count++) {
    const start = words.slice(0, count).join(" ")
    candidates = candidates.filter(other => startsWithWords(rows[other].text, start))
    if (candidates.length === 1 || count === words.length)
      return { from: start, n: Math.max(0, candidates.indexOf(index)) }
  }
  return { from: rows[index].text, n: 0 }
}

export const findArrival = (
  rows: SentenceRow[],
  intent: { sentence: string | null; from: string | null; n: number },
): SentenceWindow | null => {
  if (intent.sentence) return findSentenceWindow(rows, intent.sentence, intent.n)
  if (intent.from) return findSentenceByStart(rows, intent.from, intent.n)
  return null
}

const isTimed = (row: SentenceRow | undefined): row is SentenceRow => Boolean(row?.text && row.startTime && row.endTime)

const timedIndexes = (rows: SentenceRow[]) => rows.flatMap((row, index) => (isTimed(row) ? [index] : []))

function windowOf(rows: SentenceRow[], matches: (text: string) => boolean, n: number): SentenceWindow {
  const found = rows.flatMap((row, index) => (isTimed(row) && matches(row.text) ? [{ row, index }] : []))
  if (found.length === 0) return { ok: false, reason: "missing" }

  const { row, index } = found[n] ?? found[0]
  return {
    ok: true,
    index,
    startSeconds: transToSeconds(row.startTime),
    endSeconds: transToSeconds(row.endTime),
    ambiguous: found.length > 1,
  }
}
