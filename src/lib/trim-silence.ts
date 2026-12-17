const FRAME_SECONDS = 0.02
const MARGIN_SECONDS = 0.3
const FLOOR = 0.015
const RELATIVE = 0.1

export const trimSilence = (samples: Float32Array, sampleRate: number): Float32Array => {
  const frame = Math.max(1, Math.round(FRAME_SECONDS * sampleRate))
  const levels: number[] = []
  for (let at = 0; at < samples.length; at += frame) {
    const end = Math.min(samples.length, at + frame)
    let sum = 0
    for (let i = at; i < end; i++) sum += samples[i] * samples[i]
    levels.push(Math.sqrt(sum / (end - at)))
  }
  const loudest = Math.max(0, ...levels)
  if (loudest < FLOOR) return samples
  const threshold = Math.max(FLOOR, loudest * RELATIVE)
  const first = levels.findIndex(level => level >= threshold)
  const last = levels.findLastIndex(level => level >= threshold)
  const margin = Math.round(MARGIN_SECONDS * sampleRate)
  const start = Math.max(0, first * frame - margin)
  const end = Math.min(samples.length, (last + 1) * frame + margin)
  return start === 0 && end === samples.length ? samples : samples.subarray(start, end)
}
