/**
 * Audio duration probing and range trimming.
 *
 * Unlike its siblings in this directory, **this module shells out to ffprobe / ffmpeg** — it is not pure.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Span } from "./silence.ts"

const HEADER_TOLERANCE_SECONDS = 0.5

/** Measured duration in seconds. Under DAI the feed-declared duration is wrong, so always measure. */
export function ffprobeDuration(path: string): number {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path])
    .toString()
    .trim()
  const d = Number.parseFloat(out)
  if (!Number.isFinite(d)) throw new Error(`ffprobe could not read a duration from: ${path}`)
  const end = framesEnd(path)
  if (Math.abs(d - end) > HEADER_TOLERANCE_SECONDS)
    throw new Error(
      `${path}: the header says ${d.toFixed(2)}s but the audio frames end at ${end.toFixed(2)}s. ` +
        "Rewrite the header with remuxAudio before measuring",
    )
  return d
}

function framesEnd(path: string): number {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "a:0", "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", path],
    { maxBuffer: 64 * 1024 * 1024 },
  ).toString()
  let end = 0
  for (const line of out.split("\n")) {
    const [pts, duration] = line.split(",").map(Number.parseFloat)
    if (Number.isFinite(pts) && Number.isFinite(duration)) end = Math.max(end, pts + duration)
  }
  if (!end) throw new Error(`ffprobe found no audio frames in: ${path}`)
  return end
}

export function remuxAudio(input: string, output: string) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-map", "0:a", "-c", "copy", output])
}

/**
 * Cut the file down to `keep` and concatenate the pieces, returning the measured new duration.
 *
 * - `-c copy` is lossless, but cut points snap to mp3 frame boundaries (~26ms), so **never derive
 *   the resulting duration from the intended cut points** — re-probe after concatenating and let
 *   the caller assert the drift
 * - `-map 0:a` takes the audio stream only: some delivered mp3s embed cover art, and one was
 *   measured declaring PNG while actually being JPEG (`Invalid PNG signature 0xFFD8FF…` →
 *   `dimensions not set` → header write fails). Cover art comes from index.json's imageURL,
 *   so dropping the embedded image costs nothing.
 *
 * `keep` is ascending, non-overlapping ranges to keep (seconds).
 */
export function trimAudio(input: string, output: string, keep: readonly Span[]): number {
  if (!keep.length) throw new Error("Keep ranges are empty; refusing to produce a zero-length file")
  const work = mkdtempSync(join(tmpdir(), "voxbatim-trim-"))
  try {
    const parts = keep.map(([start, end], i) => {
      const part = join(work, `part-${String(i).padStart(3, "0")}.mp3`)
      execFileSync("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        input,
        "-ss",
        start.toFixed(3),
        "-to",
        end.toFixed(3),
        "-map",
        "0:a",
        "-c",
        "copy",
        part,
      ])
      return part
    })

    const listFile = join(work, "concat.txt")
    writeFileSync(listFile, parts.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"))
    execFileSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listFile,
      "-c",
      "copy",
      output,
    ])

    return ffprobeDuration(output)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
