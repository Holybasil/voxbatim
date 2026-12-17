import { describe, expect, it } from "vitest"

import { MAX_WAV_BYTES, parseShadowForm, parseWordForm } from "./shadow-payload"
import { wavFile } from "./wav"

const form = (fields: Record<string, string | Blob>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.append(key, value)
  return data
}

const wav = (seconds: number) => new Blob([wavFile(new Float32Array(16000 * seconds), 16000).slice()])

describe("parseShadowForm", () => {
  it("takes the episode, the line and a 16 kHz WAV, and measures the audio", async () => {
    const parsed = await parseShadowForm(
      form({ slug: "an-episode", sentence: "I don't want to do it.", audio: wav(2) }),
    )
    expect(parsed).toMatchObject({ slug: "an-episode", sentenceText: "I don't want to do it.", audioMs: 2000 })
    expect(parsed?.wav.byteLength).toBe(44 + 2 * 32000)
  })

  it("refuses a missing field, an empty line or audio that is not a WAV", async () => {
    expect(await parseShadowForm(form({ sentence: "x", audio: wav(1) }))).toBeNull()
    expect(await parseShadowForm(form({ slug: "a", sentence: "", audio: wav(1) }))).toBeNull()
    expect(await parseShadowForm(form({ slug: "a", sentence: "x", audio: "text" }))).toBeNull()
    expect(await parseShadowForm(form({ slug: "a", sentence: "x", audio: new Blob([new Uint8Array(100)]) }))).toBeNull()
  })

  it("takes the longest recording and the original of a 30-second line, and refuses longer", async () => {
    expect(MAX_WAV_BYTES).toBeGreaterThanOrEqual(44 + 2 * 16000 * 30.5)
    expect(await parseShadowForm(form({ slug: "a", sentence: "x", audio: wav(30) }))).not.toBeNull()
    expect(await parseShadowForm(form({ slug: "a", sentence: "x", audio: wav(32) }))).toBeNull()
  })
})

describe("parseWordForm", () => {
  it("takes which word of the line as well", async () => {
    const parsed = await parseWordForm(form({ slug: "a", sentence: "I don't want to.", word: "2", audio: wav(1) }))
    expect(parsed).toMatchObject({ slug: "a", sentenceText: "I don't want to.", word: 2, audioMs: 1000 })
  })

  it("refuses a missing or unusable word", async () => {
    for (const word of ["", "-1", "1.5", "two", "01x"])
      expect(await parseWordForm(form({ slug: "a", sentence: "x", word, audio: wav(1) }))).toBeNull()
    expect(await parseWordForm(form({ slug: "a", sentence: "x", audio: wav(1) }))).toBeNull()
  })

  it("takes up to 8 seconds of one word, and refuses longer", async () => {
    expect(await parseWordForm(form({ slug: "a", sentence: "x", word: "0", audio: wav(8) }))).not.toBeNull()
    expect(await parseWordForm(form({ slug: "a", sentence: "x", word: "0", audio: wav(9) }))).toBeNull()
  })
})
