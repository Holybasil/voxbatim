import { describe, expect, it } from "vitest"

import { clipRange, firstFrame, id3Length, readLayout, wholeFrames } from "./mp3-range"

const HEADER_128K = [0xff, 0xfb, 0x90, 0x00]
const HEADER_128K_PADDED = [0xff, 0xfb, 0x92, 0x00]

const frame = (header: number[], length: number, tag?: string) => {
  const bytes = new Uint8Array(length)
  bytes.set(header)
  if (tag)
    bytes.set(
      [...tag].map(c => c.charCodeAt(0)),
      36,
    )
  return bytes
}

const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const id3 = (bodyLength: number) => {
  const bytes = new Uint8Array(10 + bodyLength)
  bytes.set([0x49, 0x44, 0x33, 4, 0, 0])
  bytes.set([(bodyLength >> 21) & 0x7f, (bodyLength >> 14) & 0x7f, (bodyLength >> 7) & 0x7f, bodyLength & 0x7f], 6)
  return bytes
}

describe("id3Length", () => {
  it("reads the tag's synchsafe size, header included", () => {
    expect(id3Length(id3(278 - 10))).toBe(278)
    expect(id3Length(id3(11848233 - 10).subarray(0, 10))).toBe(11848233)
  })

  it("is 0 for a file that starts with a frame", () => {
    expect(id3Length(new Uint8Array(HEADER_128K.concat(0, 0, 0, 0, 0, 0)))).toBe(0)
  })
})

describe("readLayout", () => {
  it("reads a constant bitrate file and starts the audio after its Info frame", () => {
    const layout = readLayout(join(frame(HEADER_128K, 417, "Info"), frame(HEADER_128K, 417)), 278)
    expect(layout).toEqual({ audioStart: 278 + 417, bitrateKbps: 128, sampleRate: 44100, samplesPerFrame: 1152 })
  })

  it("starts the audio at the first frame when there is no Info frame", () => {
    expect(readLayout(join(frame(HEADER_128K, 417), frame(HEADER_128K, 417)), 0)?.audioStart).toBe(0)
  })

  it("refuses a variable bitrate file, whose bytes are not proportional to time", () => {
    expect(readLayout(frame(HEADER_128K, 417, "Xing"), 278)).toBeNull()
    expect(readLayout(frame(HEADER_128K, 417, "VBRI"), 278)).toBeNull()
  })

  it("refuses bytes that are not a frame", () => {
    expect(readLayout(new Uint8Array(500), 0)).toBeNull()
  })
})

describe("clipRange", () => {
  const layout = { audioStart: 695, bitrateKbps: 128, sampleRate: 44100, samplesPerFrame: 1152 }

  it("covers the seconds asked for, with a frame to spare at each end", () => {
    const { from, to } = clipRange(layout, 10, 12)
    expect(from).toBeLessThanOrEqual(695 + 10 * 16000 - 417)
    expect(to).toBeGreaterThanOrEqual(695 + 12 * 16000 + 417)
    expect(to - from).toBeLessThan(2 * 16000 + 4 * 418)
  })

  it("never starts before the audio", () => {
    expect(clipRange(layout, 0, 1).from).toBe(695)
  })
})

describe("firstFrame", () => {
  const layout = { audioStart: 0, bitrateKbps: 128, sampleRate: 44100, samplesPerFrame: 1152 }

  it("finds the first frame whose next frame follows it, past bytes cut mid-frame", () => {
    const chunk = join(
      frame(HEADER_128K, 417).subarray(200),
      frame(HEADER_128K_PADDED, 418),
      frame(HEADER_128K, 417),
      frame(HEADER_128K_PADDED, 418),
    )
    expect(firstFrame(chunk, layout)).toBe(217)
  })

  it("skips a stray sync pattern inside the audio", () => {
    const noise = new Uint8Array(100)
    noise.set([0xff, 0xfb, 0x90, 0x00], 10)
    const chunk = join(noise, frame(HEADER_128K, 417), frame(HEADER_128K, 417))
    expect(firstFrame(chunk, layout)).toBe(100)
  })

  it("is -1 when no frame is found", () => {
    expect(firstFrame(new Uint8Array(1000), layout)).toBe(-1)
  })
})

describe("wholeFrames", () => {
  const layout = { audioStart: 0, bitrateKbps: 128, sampleRate: 44100, samplesPerFrame: 1152 }

  it("ends after the last frame that fits, dropping a frame cut short", () => {
    const chunk = join(
      frame(HEADER_128K, 417),
      frame(HEADER_128K_PADDED, 418),
      frame(HEADER_128K, 417).subarray(0, 300),
    )
    expect(wholeFrames(chunk, 0, layout)).toBe(835)
  })
})
