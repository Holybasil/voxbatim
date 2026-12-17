import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { cachedTranscription, decodingArgs, transcriptArgs } from "./whisper-cache.mjs"

const inputs = {
  audio: "9e107d9d372bb6826bd81d3542a419d6",
  whisperCli: "/opt/homebrew/Cellar/whisper-cpp/1.8.3/bin/whisper-cli",
  model: { file: "ggml-large-v3-turbo.bin", bytes: 1624555275 },
  args: decodingArgs({ prompt: "A podcast.", dtwPreset: "large.v3.turbo" }),
}
const whisper = { model: { type: "large" }, transcription: [] }
const saved = { inputs, savedAt: "2026-11-07T10:00:00.000Z", whisper }

describe("cachedTranscription", () => {
  it("returns the saved output when every input matches", () => {
    assert.deepEqual(cachedTranscription(saved, structuredClone(inputs)), { whisper, changed: [] })
  })

  it("names each input that differs", () => {
    const now = { ...inputs, audio: "e4d909c290d0fb1ca068ffaddf22cbd0", model: { ...inputs.model, bytes: 1 } }
    assert.deepEqual(cachedTranscription(saved, now), { whisper: null, changed: ["audio", "model"] })
  })

  it("re-runs for a different whisper build", () => {
    const now = { ...inputs, whisperCli: "/opt/homebrew/Cellar/whisper-cpp/1.8.4/bin/whisper-cli" }
    assert.deepEqual(cachedTranscription(saved, now).changed, ["whisperCli"])
  })

  it("re-runs when the prompt changes, because a prompt is a decoding input", () => {
    const now = { ...inputs, args: decodingArgs({ prompt: "Another podcast.", dtwPreset: "large.v3.turbo" }) }
    assert.deepEqual(cachedTranscription(saved, now).changed, ["args"])
  })

  it("treats a missing or unrecognised file as no saved output", () => {
    for (const cache of [null, {}, { whisper }, { inputs }])
      assert.deepEqual(cachedTranscription(cache, inputs), { whisper: null, changed: ["no saved output"] })
  })
})

describe("decodingArgs", () => {
  it("keeps flash attention off, without which DTW is silently disabled", () => {
    const args = decodingArgs({ prompt: "A podcast.", dtwPreset: "large.v3.turbo" })
    assert.ok(args.includes("-nfa"))
    assert.equal(args[args.indexOf("-dtw") + 1], "large.v3.turbo")
  })
})

describe("transcriptArgs", () => {
  const files = { model: "m.bin", wav: "a.wav", prompt: "Show, Host.", outBase: "out" }

  it("decodes a whole file exactly as ingest always has", () => {
    assert.deepEqual(transcriptArgs(files), [
      ...["-m", "m.bin", "-f", "a.wav", "-l", "en", "--prompt", "Show, Host."],
      ...["-ovtt", "-of", "out", "-t", "8"],
    ])
  })

  it("restarts at an offset in whole milliseconds", () => {
    assert.deepEqual(transcriptArgs({ ...files, offsetSeconds: 75.68 }).slice(-2), ["-ot", "75680"])
  })
})
