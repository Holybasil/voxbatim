/**
 * Detecting non-speech ranges in an audio file.
 *
 * Unlike most of its siblings in this directory, **this module shells out to ffmpeg** — it is not
 * pure. Its consumers (dead-air.ts, snap-to-silence.ts) take the ranges it returns as plain data,
 * which is what keeps them testable without any audio on disk.
 */
import { spawnSync } from "node:child_process"

export const DEFAULTS = {
  /* Measured on on-point-on-brand: room tone sits below this, the station sting peaks at −7.1 dB and
   * speech well above. −32 dB also worked but caught shallow in-sentence breaths. */
  noise: "-38dB",
  /* Shorter dips are plosive gaps inside a word, not boundaries. */
  minDuration: 0.25,
}

export type Span = [number, number]

interface DetectSilenceOptions {
  noise?: string
  minDuration?: number
  duration?: number | null
  window?: Span | null
}

/**
 * `options.duration` closes a silence that runs to EOF; without it such a range is dropped.
 * `options.window` scans only that stretch, closing a silence that runs to its end there.
 * Returns ascending, non-overlapping silent ranges in seconds, on the file's timeline.
 */
export function detectSilence(path: string, options: DetectSilenceOptions = {}): Span[] {
  const { noise, minDuration, window = null } = { ...DEFAULTS, ...options }
  const offset = window ? window[0] : 0
  const duration = window ? window[1] - offset : (options.duration ?? null)
  const seek = window ? ["-ss", window[0].toFixed(3), "-t", duration!.toFixed(3)] : []

  // silencedetect reports on stderr and produces no output file; -f null discards the decoded stream
  const { stderr, status, error } = spawnSync(
    "ffmpeg",
    [
      ...["-hide_banner", "-nostats", ...seek, "-i", path],
      ...["-af", `silencedetect=noise=${noise}:d=${minDuration}`, "-f", "null", "-"],
    ],
    { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
  )
  if (error) throw new Error(`ffmpeg could not be run: ${error.message}`)
  if (status !== 0) throw new Error(`ffmpeg exited ${status} while scanning ${path}`)

  const ranges: Span[] = []
  let open: number | null = null
  for (const line of stderr.split("\n")) {
    const start = line.match(/silence_start:\s*(-?[\d.]+)/)
    if (start) {
      open = Math.max(0, Number.parseFloat(start[1]))
      continue
    }
    const end = line.match(/silence_end:\s*([\d.]+)/)
    if (end && open !== null) {
      ranges.push([open, Number.parseFloat(end[1])])
      open = null
    }
  }
  /* ffmpeg normally emits a closing silence_end at EOF, but close a dangling one ourselves rather
   * than lose it — trailing dead air is precisely what the caller is looking for. */
  if (open !== null && duration !== null && duration > open) ranges.push([open, duration])

  return ranges.map(([s, e]): Span => [s + offset, e + offset])
}

/**
 * Merge silent ranges separated by less than `gap` of sound.
 *
 * Needed because a short burst of sound splits one perceptual pause into two detected ranges. The
 * station sting on on-point-on-brand is 0.85s of music between silences at 9.264–9.817 and
 * 10.664–11.343; without merging, a switch point snaps to the sting's leading edge instead of the
 * point where the next sentence starts.
 *
 * **This deliberately chains through short speech too.** Measured on the same episode: "Welcome to
 * Think Fast, Talk Smart, the podcast." is three bursts separated by 0.65s and 0.72s of speech, and
 * merging the whole 18.2–20.4s region is what puts the following switch point after "the podcast."
 * rather than inside it. That is the useful behaviour — the question being asked is "where does the
 * next sentence begin", not "where does sound resume".
 *
 * The cost is that a one-word utterance between two pauses can be swallowed. Callers bound this:
 * snapToSilence refuses to move a switch point past its neighbours, and align.ts prints every move.
 *
 * `ranges` must be ascending.
 */
export function mergeSilence(ranges: readonly Span[], gap = 1.0): Span[] {
  const out: Span[] = []
  for (const [s, e] of ranges) {
    const last = out[out.length - 1]
    if (last && s - last[1] < gap) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

/** Seconds of [start, end] covered by `ranges`. */
export const silentSeconds = (ranges: readonly Span[], start: number, end: number) =>
  ranges.reduce((sum, [s, e]) => sum + Math.max(0, Math.min(end, e) - Math.max(start, s)), 0)
