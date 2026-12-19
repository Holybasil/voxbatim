/**
 * Moving caption switch points onto measured speech boundaries. Pure — no network, no filesystem.
 *
 * A **switch point** is the instant one line's end shares with the next line's start; the highlight
 * moves on when the playhead reaches it.
 *
 * vtt-to-sentences interpolates inside a cue by character offset, which assumes every character
 * costs the same time. Non-speech inside a cue breaks that: on on-point-on-brand a 2.1s station
 * sting sits between two sentences within one 17s cue, so the character-proportional split landed at
 * 8.06s — mid-music — while the second sentence starts at 11.34s.
 *
 * The fix is to stop computing the instant and start measuring it: for each switch point, if there
 * is a silence nearby, move the point to where that silence **ends**, i.e. where the next sentence
 * actually begins.
 *
 * **Known ceiling.** Silence says where speech pauses, never whose speech it was. When a switch
 * point is already correct and the next pause falls inside the *following* line, the candidate is
 * indistinguishable from a genuine correction — only the minLine guard below separates them, and
 * only when the swallowed line is short. Real word timestamps (`whisper-cli -ojf`) would remove the
 * guesswork and retire this module; until then `--dry-run` review is mandatory, not optional.
 */
import type { Span } from "./silence.ts"
import { type Sentence, secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

export interface SnapMove {
  index: number
  from: number
  to: number
}

export interface SwitchPointDrift {
  index: number
  at: number
  distance: number
}

export const DEFAULTS = {
  /* A silence must reach into ±tolerance of the switch point to be a candidate. Wider than this and
   * unrelated pauses start winning. Note the chosen end may itself sit further away than tolerance —
   * that is the point: on on-point-on-brand the sting's silence reaches back to 9.26s, inside the
   * window, and its end at 11.34s is 3.29s from the original estimate. */
  tolerance: 2.5,
  /* Both neighbours must keep at least this much after a move. Without it a switch point can reach
   * past a whole short line and collapse it: measured on a second pass over on-point-on-brand, the
   * line 2/3 point wanted to jump 3.4s to the far side of "Welcome to Think Fast, Talk Smart, the
   * podcast.", leaving that line 0.028s long. The shortest genuine caption across the library is
   * 0.257s ("Yeah."), so anything under a quarter second is a collapsed line, not a caption. */
  minLine: 0.25,
  /* Below this a move is measurement noise, not a correction — mp3 frames quantise to ~26ms and
   * re-detecting silence on a re-encoded file shifts edges by about that much. Ignoring them is what
   * makes running align.ts twice a genuine no-op. */
  minMove: 0.05,
}

const pickSilenceEnd = (point: number, silence: readonly Span[], tolerance: number) => {
  const lo = point - tolerance
  const hi = point + tolerance
  let best: number | null = null
  for (const [s, e] of silence) {
    if (e < lo || s > hi) continue
    if (best === null || Math.abs(e - point) < Math.abs(best - point)) best = e
  }
  return best
}

/**
 * `silence` must be ascending; merge short interruptions first (see mergeSilence).
 * `options.range` limits which switch points are considered, in seconds on the sentences' own timeline.
 */
export function snapToSilence(
  sentences: readonly Sentence[],
  silence: readonly Span[],
  options: { tolerance?: number; minLine?: number; minMove?: number; range?: Span | null } = {},
): { sentences: Sentence[]; moves: SnapMove[] } {
  const { tolerance, minLine, minMove, range = null } = { ...DEFAULTS, ...options }

  const times = sentences.map(s => ({
    start: timestampToSeconds(s.startTime),
    end: timestampToSeconds(s.endTime),
    text: s.text,
  }))
  const moves: SnapMove[] = []

  for (let i = 0; i + 1 < times.length; i++) {
    const point = times[i].end
    /* Lines are not required to be contiguous — sub-second seams between them are normal and the
     * player skips them. Only a shared instant is a switch point; leave existing gaps alone. */
    if (Math.abs(times[i + 1].start - point) > 0.001) continue
    if (range && (point < range[0] || point > range[1])) continue

    const candidate = pickSilenceEnd(point, silence, tolerance)
    if (candidate === null || Math.abs(candidate - point) < minMove) continue
    /* Never reorder, and never crush a neighbour down to nothing. */
    if (candidate - times[i].start < minLine || times[i + 1].end - candidate < minLine) continue

    times[i].end = candidate
    times[i + 1].start = candidate
    moves.push({ index: i, from: point, to: candidate })
  }

  return {
    sentences: times.map(t => ({
      startTime: secondsToTimestamp(t.start),
      endTime: secondsToTimestamp(t.end),
      text: t.text,
    })),
    moves,
  }
}

/**
 * How far each switch point sits from the nearest silence — the signal behind `align.ts --check`.
 *
 * This is a weak proxy for "the captions match the audio": continuous speech legitimately has no
 * detectable silence at a sentence boundary, so a large distance is a prompt to listen, not a defect.
 * Returns one entry per switch point.
 */
export function switchPointDrift(
  sentences: readonly Pick<Sentence, "startTime" | "endTime">[],
  silence: readonly Span[],
): SwitchPointDrift[] {
  const out: SwitchPointDrift[] = []
  const times = sentences.map(s => ({
    start: timestampToSeconds(s.startTime),
    end: timestampToSeconds(s.endTime),
  }))
  for (let i = 0; i + 1 < times.length; i++) {
    const point = times[i].end
    if (Math.abs(times[i + 1].start - point) > 0.001) continue
    let distance = Infinity
    for (const [s, e] of silence) {
      const d = point >= s && point <= e ? 0 : Math.min(Math.abs(point - s), Math.abs(point - e))
      if (d < distance) distance = d
    }
    out.push({ index: i, at: point, distance })
  }
  return out
}
