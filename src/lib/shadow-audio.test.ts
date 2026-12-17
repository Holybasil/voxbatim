import { describe, expect, it } from "vitest"

import { shadowSamples } from "./shadow-audio"
import { SHADOW_SAMPLE_RATE } from "./shadow-payload"

const tone = (seconds: number) =>
  Float32Array.from({ length: seconds * SHADOW_SAMPLE_RATE }, (_, i) => 0.3 * Math.sin(i / 5))

describe("shadowSamples", () => {
  it("sends under 30 seconds of a 31-second take", () => {
    for (const trim of [false, true]) {
      expect(shadowSamples(tone(31), { trim }).length).toBeLessThan(30 * SHADOW_SAMPLE_RATE)
    }
  })

  it("leaves a shorter take whole", () => {
    expect(shadowSamples(tone(12), { trim: false }).length).toBe(12 * SHADOW_SAMPLE_RATE)
  })
})
