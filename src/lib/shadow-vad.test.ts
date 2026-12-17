import { describe, expect, it } from "vitest"

import { VAD_FRAME_MS, WORD_VAD, createVad } from "./shadow-vad"

const NOISE = -55
const SPEECH = -22
const ZERO = -140

const run = (parts: [ms: number, db: number][], options?: Parameters<typeof createVad>[0]) => {
  const vad = createVad(options)
  let t = 0
  for (const [ms, db] of parts) {
    for (const end = t + ms; t < end; t += VAD_FRAME_MS) {
      const stop = vad.push(t, db)
      if (stop) return { stop, at: t, spoke: vad.spoke }
    }
  }
  return { stop: null, at: t, spoke: vad.spoke }
}

describe("createVad", () => {
  it("keeps listening through a 2s pause in the middle of a line", () => {
    const result = run([
      [500, NOISE],
      [3000, SPEECH],
      [2000, NOISE],
      [3000, SPEECH],
      [4000, NOISE],
    ])
    expect(result.stop).toBe("pause")
    expect(result.at).toBeGreaterThanOrEqual(8500 + 3000 - VAD_FRAME_MS)
  })

  it("stops about 3s after the reader goes quiet", () => {
    const result = run([
      [500, NOISE],
      [4000, SPEECH],
      [5000, NOISE],
    ])
    expect(result).toMatchObject({ stop: "pause", spoke: true })
    expect(result.at).toBeGreaterThanOrEqual(4500 + 3000 - VAD_FRAME_MS)
    expect(result.at).toBeLessThanOrEqual(4500 + 3000 + VAD_FRAME_MS)
  })

  it("stops at 6s when nobody speaks", () => {
    expect(run([[10000, NOISE]])).toMatchObject({ stop: "silent", at: 6000, spoke: false })
  })

  it("stops at 29.5s however long the reader goes on", () => {
    expect(
      run([
        [500, NOISE],
        [40000, SPEECH],
      ]),
    ).toMatchObject({ stop: "limit", at: 29500 })
  })

  it("does not count a click at the start as speaking", () => {
    expect(
      run([
        [400, NOISE],
        [50, SPEECH],
        [10000, NOISE],
      ]),
    ).toMatchObject({ stop: "silent", at: 6000, spoke: false })
  })

  it("ignores the all-zero frames a microphone gives while it starts", () => {
    const result = run([
      [400, ZERO],
      [300, -48],
      [3000, SPEECH],
      [5000, -48],
    ])
    expect(result.stop).toBe("pause")
    expect(result.at).toBeLessThan(3700 + 3000 + 2 * VAD_FRAME_MS)
  })

  it("hears the reader stop in a room whose noise wobbles near the quiet line", () => {
    const vad = createVad()
    let t = 0
    const at = (db: number) => vad.push(t, db)
    for (; t < 1000; t += VAD_FRAME_MS) expect(at(-38 + ((t / VAD_FRAME_MS) % 2 === 0 ? 3 : -3))).toBeNull()
    for (; t < 4000; t += VAD_FRAME_MS) expect(at(SPEECH)).toBeNull()
    let stop: ReturnType<typeof vad.push> = null
    for (; t < 12000 && !stop; t += VAD_FRAME_MS) stop = at(-38 + ((t / VAD_FRAME_MS) % 3 === 0 ? 3 : -3))
    expect(stop).toBe("pause")
    expect(t).toBeLessThan(4000 + 3000 + 3 * VAD_FRAME_MS)
  })

  it("still hears the reader stop in a noisy room", () => {
    const result = run([
      [1000, -42],
      [3000, SPEECH],
      [5000, -42],
    ])
    expect(result.stop).toBe("pause")
    expect(result.at).toBeLessThan(4000 + 3000 + 2 * VAD_FRAME_MS)
  })

  it("is ready once it has measured the room, and not before", () => {
    const vad = createVad(WORD_VAD)
    let t = 0
    for (; t < 3 * VAD_FRAME_MS; t += VAD_FRAME_MS) vad.push(t, NOISE)
    expect(vad.ready).toBe(false)
    vad.push(t, NOISE)
    expect(vad.ready).toBe(true)
  })

  it("does not count the all-zero start frames towards being ready", () => {
    const vad = createVad(WORD_VAD)
    let t = 0
    for (; t < 400; t += VAD_FRAME_MS) vad.push(t, ZERO)
    expect(vad.ready).toBe(false)
  })

  it("hears a short word said the moment it is ready, and stops 1s after it", () => {
    const vad = createVad(WORD_VAD)
    let t = 0
    for (; !vad.ready; t += VAD_FRAME_MS) expect(vad.push(t, NOISE)).toBeNull()
    const spokeFrom = t
    for (const end = t + 300; t < end; t += VAD_FRAME_MS) expect(vad.push(t, SPEECH)).toBeNull()
    expect(vad.spoke).toBe(true)
    let stop: ReturnType<typeof vad.push> = null
    for (; !stop && t < 6000; t += VAD_FRAME_MS) stop = vad.push(t, NOISE)
    expect(stop).toBe("pause")
    expect(t).toBeLessThanOrEqual(spokeFrom + 300 + 1000 + 2 * VAD_FRAME_MS)
  })

  it("a word that nobody says stops as not heard 2s after listening starts", () => {
    expect(run([[10000, NOISE]], WORD_VAD)).toMatchObject({ stop: "silent", at: 2200, spoke: false })
  })

  it("a word take stops at 6s however long the reader goes on", () => {
    expect(
      run(
        [
          [500, NOISE],
          [40000, SPEECH],
        ],
        WORD_VAD,
      ),
    ).toMatchObject({ stop: "limit", at: 6000 })
  })
})
