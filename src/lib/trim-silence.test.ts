import { describe, expect, it } from "vitest"

import { trimSilence } from "./trim-silence"

const RATE = 16_000

const signal = (parts: [seconds: number, amplitude: number][]) => {
  const total = parts.reduce((sum, [seconds]) => sum + Math.round(seconds * RATE), 0)
  const samples = new Float32Array(total)
  let at = 0
  for (const [seconds, amplitude] of parts) {
    const count = Math.round(seconds * RATE)
    for (let i = 0; i < count; i++) samples[at + i] = amplitude * Math.sin((2 * Math.PI * 220 * i) / RATE)
    at += count
  }
  return samples
}

const seconds = (samples: Float32Array) => samples.length / RATE

describe("trimSilence", () => {
  it("cuts long silence before and after speech, keeping a margin either side", () => {
    const trimmed = trimSilence(
      signal([
        [3, 0.002],
        [2, 0.3],
        [4, 0.002],
      ]),
      RATE,
    )
    expect(seconds(trimmed)).toBeGreaterThan(2.5)
    expect(seconds(trimmed)).toBeLessThan(2.7)
  })

  it("keeps quiet speech between louder words", () => {
    const trimmed = trimSilence(
      signal([
        [1, 0.001],
        [0.5, 0.4],
        [1, 0.05],
        [0.5, 0.4],
        [1, 0.001],
      ]),
      RATE,
    )
    expect(seconds(trimmed)).toBeGreaterThan(2.5)
    expect(seconds(trimmed)).toBeLessThan(2.7)
  })

  it("never cuts into the margin past either end of the recording", () => {
    const samples = signal([
      [0.1, 0.3],
      [0.2, 0.002],
    ])
    expect(trimSilence(samples, RATE).length).toBe(samples.length)
  })

  it("returns a recording with no speech unchanged", () => {
    const samples = signal([[2, 0.001]])
    expect(trimSilence(samples, RATE)).toBe(samples)
  })
})
