import { describe, expect, it } from "vitest"

import { type StreamLine, readStream, streamResponse } from "./mentor-stream"

const streamOf = (chunks: string[]) =>
  new ReadableStream<string>({
    start: controller => {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })

const collect = async (chunks: string[]) => {
  const texts: string[] = []
  const last = await readStream(streamOf(chunks), text => texts.push(text))
  return { texts, last }
}

describe("readStream", () => {
  it("accumulates deltas and returns the done line", async () => {
    const { texts, last } = await collect([
      '{"type":"delta","text":"{\\"a\\":"}\n{"type":"delta","text":"\\"x"}\n',
      '{"type":"done","payload":{"a":"x"}}\n',
    ])
    expect(texts).toEqual(['{"a":"x'])
    expect(last).toEqual({ type: "done", payload: { a: "x" } })
  })

  it("joins a line split across chunks", async () => {
    const { texts, last } = await collect([
      '{"type":"del',
      'ta","text":"ab"}\n{"type":"err',
      'or","failure":"model"}\n',
    ])
    expect(texts).toEqual(["ab"])
    expect(last).toEqual({ type: "error", failure: "model" })
  })

  it("says when the first line arrives, before any words", async () => {
    const seen: string[] = []
    await readStream(
      streamOf(['{"type":"delta","text":""}\n', '{"type":"delta","text":"a"}\n', '{"type":"done","payload":1}\n']),
      text => seen.push(text),
      () => seen.push("first"),
    )
    expect(seen).toEqual(["first", "a"])
  })

  it("returns null when the stream ends without a final line or carries garbage", async () => {
    expect((await collect(['{"type":"delta","text":"a"}\n'])).last).toBeNull()
    expect((await collect(["not json\n"])).last).toBeNull()
    expect((await collect(['{"type":"error","failure":"other"}\n'])).last).toBeNull()
  })

  it("carries a model failure's coarse cause, and keeps the line without a cause it does not know", async () => {
    expect((await collect(['{"type":"error","failure":"model","cause":"credit"}\n'])).last).toEqual({
      type: "error",
      failure: "model",
      cause: "credit",
    })
    expect((await collect(['{"type":"error","failure":"model","cause":"invalid x-api-key"}\n'])).last).toEqual({
      type: "error",
      failure: "model",
    })
  })
})

describe("streamResponse", () => {
  it("writes each line as NDJSON and closes", async () => {
    const lines: StreamLine[] = [
      { type: "delta", text: "a\nb" },
      { type: "done", payload: { ok: true } },
    ]
    const response = streamResponse(async send => lines.forEach(send))
    expect(response.headers.get("content-type")).toBe("application/x-ndjson")
    const texts: string[] = []
    const last = await readStream(response.body!.pipeThrough(new TextDecoderStream()), text => texts.push(text))
    expect(texts).toEqual(["a\nb"])
    expect(last).toEqual({ type: "done", payload: { ok: true } })
  })

  it("keeps running after the reader goes away", async () => {
    let finished = false
    const response = streamResponse(async send => {
      send({ type: "delta", text: "a" })
      await new Promise(resolve => setTimeout(resolve, 10))
      send({ type: "delta", text: "b" })
      finished = true
    })
    await response.body!.cancel()
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(finished).toBe(true)
  })
})
