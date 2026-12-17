import { describe, expect, it } from "vitest"

import { wavFile } from "./wav"

const text = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

describe("wavFile", () => {
  const samples = new Float32Array([0, 1, -1, 0.5, 2])
  const bytes = wavFile(samples, 16000)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  it("writes a 16 kHz mono 16-bit PCM header", () => {
    expect(bytes.length).toBe(44 + 2 * samples.length)
    expect(text(bytes, 0, 4)).toBe("RIFF")
    expect(view.getUint32(4, true)).toBe(36 + 2 * samples.length)
    expect(text(bytes, 8, 8)).toBe("WAVEfmt ")
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(28, true)).toBe(32000)
    expect(view.getUint16(34, true)).toBe(16)
    expect(text(bytes, 36, 4)).toBe("data")
    expect(view.getUint32(40, true)).toBe(2 * samples.length)
  })

  it("scales samples to 16 bits and clamps what is out of range", () => {
    expect([0, 1, 2, 3, 4].map(i => view.getInt16(44 + 2 * i, true))).toEqual([0, 32767, -32768, 16384, 32767])
  })
})
