/**
 * Planning the head/tail dead-air trim. Pure — no network, no filesystem.
 *
 * Ad cut points sit in measured silence, and used to sit on whisper's cue boundaries. On one
 * episode the head cut landed 3.9s before the first word and the tail cut left 4.3s of
 * room tone, so the delivered file both opened and closed on silence.
 *
 * The two margins and the threshold are coupled, and that coupling is what keeps this idempotent:
 * a run leaves `leadIn` / `leadOut` of silence behind, and the next run only acts on edge silence of
 * at least `minEdgeSilence`. Raise either margin to the threshold or beyond and the script eats into
 * the episode one slice per run — hence the assertion below rather than a comment.
 */
import type { Span } from "./silence.ts"

interface EdgeTrimOptions {
  leadIn?: number
  leadOut?: number
  minEdgeSilence?: number
  edgeWindow?: number
}

export const DEFAULTS = {
  /* Cutting at the detected onset clips soft consonants: silencedetect's threshold flips after the
   * attack, and `-c copy` snaps to an mp3 frame (~26ms). Opening on sample 0 also reads as a glitch. */
  leadIn: 0.3,
  /* Wider than leadIn so the outro keeps a beat of decay. */
  leadOut: 0.5,
  /* Below this, silence at an edge is intentional pacing rather than an artefact. */
  minEdgeSilence: 0.8,
  /* How far from an edge a silence may begin (or end) and still count as edge silence. On
   * on-point-on-brand the trimmed file opens with 0.24s of the ad's decaying tail before the room
   * tone starts, so anchoring strictly at 0 would have missed it. */
  edgeWindow: 1.0,
}

/**
 * `duration` is the measured length of the file; `silence` is ascending silent ranges spanning the
 * whole file. Returns the range to keep; `[0, duration]` means nothing to do.
 */
export function planEdgeTrim(
  duration: number,
  silence: readonly Span[],
  options: EdgeTrimOptions = {},
): { headCut: number; tailCut: number } {
  const { leadIn, leadOut, minEdgeSilence, edgeWindow } = { ...DEFAULTS, ...options }
  if (leadIn >= minEdgeSilence || leadOut >= minEdgeSilence)
    throw new Error(
      `leadIn (${leadIn}s) and leadOut (${leadOut}s) must stay under minEdgeSilence (${minEdgeSilence}s), ` +
        "otherwise re-running the trim keeps shaving the episode",
    )

  let headCut = 0
  let tailCut = duration

  /* Only ranges touching an edge qualify — silence in the body is a real pause. */
  const first = silence[0]
  if (first && first[0] <= edgeWindow && first[1] - first[0] >= minEdgeSilence) headCut = Math.max(0, first[1] - leadIn)

  const last = silence[silence.length - 1]
  if (last && duration - last[1] <= edgeWindow && last[1] - last[0] >= minEdgeSilence)
    tailCut = Math.min(duration, last[0] + leadOut)

  if (tailCut - headCut < 1)
    throw new Error(`Edge trim would leave ${(tailCut - headCut).toFixed(2)}s of audio; refusing`)

  return { headCut, tailCut }
}

export function protectSpeech(
  { headCut, tailCut }: { headCut: number; tailCut: number },
  speech: readonly Span[],
  duration: number,
  options: EdgeTrimOptions = {},
) {
  const { leadIn, leadOut, minEdgeSilence } = { ...DEFAULTS, ...options }
  const spans = speech.filter(([start, end]) => end > start)
  const limited = { head: false, tail: false }
  if (!spans.length) return { headCut, tailCut, limited }

  const safeHead = Math.max(0, Math.min(...spans.map(([start]) => start)) - leadIn)
  const safeTail = Math.min(duration, Math.max(...spans.map(([, end]) => end)) + leadOut)

  if (safeHead < headCut) {
    headCut = safeHead < minEdgeSilence ? 0 : safeHead
    limited.head = true
  }
  if (safeTail > tailCut) {
    tailCut = duration - safeTail < minEdgeSilence ? duration : safeTail
    limited.tail = true
  }
  return { headCut, tailCut, limited }
}
