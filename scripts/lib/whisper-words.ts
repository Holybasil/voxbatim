/**
 * whisper-cli's `--output-json-full` transcription → a flat word list. Pure — takes parsed JSON.
 *
 * Four things about that format cost an afternoon each if they are not known:
 *
 * - **Tokens are not words.** "ChatGPT" is four of them. They merge on the leading-space
 *   convention: a token whose text starts with a space begins a new word.
 * - **`t_dtw` is in centiseconds**, unlike the sibling `offsets`, which are milliseconds.
 * - **`t_dtw` marks where a word *ends*, not where it starts** — so a word's start is the previous
 *   word's `t_dtw`, and a multi-token word takes its **last** token's, never its first.
 * - Read as a start, every word lights as its audio finishes. That is what shipped first, and it was
 *   caught by listening rather than by any check here.
 *
 * Two independent measurements on on-point-on-brand settled it, after a silence-based check had
 * pointed the other way:
 *
 * - **Word duration tracks word length far better as an end**: r = 0.49 against r = 0.35 over ~3480
 *   words. Read as a start, "communication" takes 0.40s and "and" takes 0.72s.
 * - **The audio's energy envelope averaged over all 3638 words peaks 50–75ms *before* `t_dtw` and
 *   bottoms out 25–50ms after it** — the shape of a word ending into the gap that follows it, and
 *   the exact opposite of an onset.
 *
 * The check that failed was comparing `t_dtw` against silence boundaries and against the median
 * interval between consecutive `t_dtw`s. That interval is the word duration under *either* reading,
 * so it never discriminated — it just looked like it did.
 *
 * Why `t_dtw` at all rather than the `offsets` whisper already emits: those sit a median 540ms from
 * the DTW ones (p90 1360ms), which is glaring as word highlighting.
 */

/** whisper's own markers — [_BEG_], [_TT_120] and friends. They carry no t_dtw and are not speech. */
const SPECIAL = /^\[_/

/**
 * How far back a word's start may be pushed when the previous word's end is further away than this.
 *
 * In running speech the previous word ends where the next begins, so this never binds: measured word
 * durations are a median 0.30s and p90 0.70s. What it guards is the word after a **pause** — there,
 * "starts when the last word ended" would light it seconds early, in silence. Capping means such a
 * word lights at most this far before it finishes, which errs slightly early on a long word and is
 * the right direction to err: late is the failure mode that reads as broken.
 */
export const MAX_WORD_SECONDS = 0.6

interface WhisperToken {
  text: string
  t_dtw: number
}

export interface TimedWord {
  text: string
  start: number
  end: number
}

/**
 * @param transcription the JSON's `transcription` array
 * @returns seconds, on the timeline of the file that was transcribed. `end` is measured; `start` is
 *   derived from the previous word's `end`.
 */
export function wordsFromTranscription(transcription: { tokens: WhisperToken[] }[]): TimedWord[] {
  const words: { text: string; end: number }[] = []
  for (const segment of transcription ?? []) {
    for (const token of segment.tokens ?? []) {
      if (SPECIAL.test(token.text)) continue
      if (!(token.t_dtw >= 0)) {
        throw new Error(
          `token ${JSON.stringify(token.text)} has t_dtw ${token.t_dtw}. ` +
            `Flash attention silently disables DTW — pass -nfa to whisper-cli.`,
        )
      }
      const end = token.t_dtw / 100
      // A continuation token extends the word it belongs to, so the word's end moves with it.
      if (token.text.startsWith(" ") || !words.length) words.push({ text: token.text.trim(), end })
      else {
        words[words.length - 1].text += token.text
        words[words.length - 1].end = end
      }
    }
  }

  const spoken = words.filter(w => w.text)
  return spoken.map((word, i) => ({
    text: word.text,
    start: Math.max(
      0,
      i === 0 ? word.end - MAX_WORD_SECONDS : Math.max(spoken[i - 1].end, word.end - MAX_WORD_SECONDS),
    ),
    end: word.end,
  }))
}
