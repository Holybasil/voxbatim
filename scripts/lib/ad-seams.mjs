/**
 * Locating DAI ads and moving each seam onto the audio.
 *
 * Unlike ad-cuts.mjs, **this module shells out to ffmpeg and whisper-cli** — it is not pure. It
 * measures (words and silence around each seam) and hands the numbers to ad-cuts.mjs, which decides.
 */
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { alignSeam, cutsInOrder, detectAdCuts, episodeWords, planCuts } from "./ad-cuts.mjs"
import { detectSilence } from "./silence.mjs"
import { parseVtt } from "./vtt-to-sentences.mjs"
import { wordsFromTranscription } from "./whisper-words.mjs"

export const MODEL_DIR = join(process.env.HOME, ".whisper-models")
export const MODEL_NAME = "large-v3-turbo"
export const MODEL_PATH = join(MODEL_DIR, `ggml-${MODEL_NAME}.bin`)
const DTW_PRESET = "large.v3.turbo"
export const SILENCE_LEVELS = ["-38dB", "-30dB"]
export const PAUSE_LEVELS = [
  { noise: "-38dB" },
  { noise: "-30dB" },
  { noise: "-25dB", minDuration: 0.1 },
  { noise: "-20dB", minDuration: 0.1 },
]

function runTool(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw new Error(`${cmd} could not be run: ${r.error.message}`)
  if (r.status !== 0) throw new Error(`${cmd} exited ${r.status}: ${r.stderr.trim().split("\n").at(-1)}`)
}

const DECODING_ARGS = ["-l", "en", "-ojf", "-dtw", DTW_PRESET, "-nfa", "-t", "8"]

function hear(audioPath, [from, to], { work, modelPath }) {
  const base = join(work, `seam-${from.toFixed(3)}`)
  const wav = `${base}.wav`
  runTool("ffmpeg", [
    ...["-hide_banner", "-loglevel", "error", "-y"],
    ...["-ss", from.toFixed(3), "-t", (to - from).toFixed(3), "-i", audioPath],
    ...["-ar", "16000", "-ac", "1", wav],
  ])
  runTool("whisper-cli", ["-m", modelPath, "-f", wav, ...DECODING_ARGS, "-of", base])
  const { transcription } = JSON.parse(readFileSync(`${base}.json`, "utf-8"))
  return wordsFromTranscription(transcription).map(w => ({ text: w.text, start: w.start + from, end: w.end + from }))
}

function measure(audioPath, [from, to], { work, modelPath, levels = SILENCE_LEVELS.map(noise => ({ noise })) }) {
  return {
    words: hear(audioPath, [from, to], { work, modelPath }),
    silence: levels.map(({ noise, minDuration }) => ({
      level: minDuration === undefined ? noise : `${noise}/${minDuration}s`,
      ranges: detectSilence(audioPath, {
        noise,
        ...(minDuration === undefined ? {} : { minDuration }),
        window: [from, to],
      }),
    })),
  }
}

export function hearWindow(audioPath, window, { modelPath = MODEL_PATH } = {}) {
  const work = mkdtempSync(join(tmpdir(), "voxbatim-hear-"))
  try {
    return hear(audioPath, window, { work, modelPath })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export function measureWindow(audioPath, window, { modelPath = MODEL_PATH, levels } = {}) {
  const work = mkdtempSync(join(tmpdir(), "voxbatim-seams-"))
  try {
    return measure(audioPath, window, { work, modelPath, ...(levels ? { levels } : {}) })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * @param {object} input
 * @param {string} input.audioPath the delivered audio `vtt` was transcribed from
 * @param {string} input.vtt whisper's transcript of it
 * @param {string} input.masterVtt the publisher transcript
 * @param {number} input.duration measured length of `audioPath`
 * @param {boolean} [input.align] false leaves every seam on whisper's cue boundary
 * @returns {ReturnType<typeof planCuts> & {
 *   cues: ReturnType<typeof parseVtt>,
 *   aligned: string[],
 *   unaligned: string[],
 * }} `aligned` and `unaligned` are one log line per seam
 */
export function planAdCuts({ audioPath, vtt, masterVtt, duration, align = true, modelPath = MODEL_PATH }) {
  const cues = parseVtt(vtt)
  const plan = planCuts(cues, detectAdCuts(vtt, masterVtt).blocks, masterVtt, duration)
  const aligned = []
  const unaligned = []
  if (!align || !plan.seams.length) return { ...plan, cues, aligned, unaligned }

  const work = mkdtempSync(join(tmpdir(), "voxbatim-seams-"))
  try {
    for (const seam of plan.seams) {
      const where = `Seam at ${seam.boundary.toFixed(2)}s (ad ${seam.edge === "start" ? "starts" : "ends"})`
      let result
      try {
        const { words, silence } = measure(audioPath, seam.window, { work, modelPath })
        result = alignSeam({ ...seam, words, inEpisode: episodeWords(words, masterVtt, seam), silence })
      } catch (e) {
        result = { at: null, reason: `could not measure it: ${e.message}` }
      }
      if (result.at === null) {
        unaligned.push(`${where} not aligned: ${result.reason}; left on whisper's cue boundary`)
        continue
      }
      const side = seam.edge === "start" ? 0 : 1
      plan.cuts[seam.cut][side] = result.at
      if (!cutsInOrder(plan.cuts)) {
        plan.cuts[seam.cut][side] = seam.boundary
        unaligned.push(
          `${where} not aligned: ${result.at.toFixed(2)}s would leave a cut running backwards or into another; left on whisper's cue boundary`,
        )
        continue
      }
      aligned.push(
        `seam ${seam.boundary.toFixed(2)}s → ${result.at.toFixed(2)}s, in silence ${result.silence[0].toFixed(2)}–${result.silence[1].toFixed(2)}s at ${result.level} between «${result.between[0]}» and «${result.between[1]}»`,
      )
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  return { ...plan, cues, aligned, unaligned }
}
