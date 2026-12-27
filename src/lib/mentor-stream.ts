import { type ModelCause, isModelCause } from "./model-cause"
import type { MentorMessage } from "./sentence-analysis"

export const STREAM_TYPE = "application/x-ndjson"

export type StreamLine =
  | { type: "delta"; text: string }
  | { type: "done"; payload: unknown }
  | {
      type: "error"
      failure: "model" | "storage" | "paused"
      until?: string
      cause?: ModelCause
      question?: MentorMessage
    }

export const streamResponse = (run: (send: (line: StreamLine) => void) => Promise<void>) => {
  const encoder = new TextEncoder()
  let open = true
  const body = new ReadableStream<Uint8Array>({
    start: async controller => {
      const send = (line: StreamLine) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
        } catch {
          open = false
        }
      }
      try {
        await run(send)
      } finally {
        if (open) {
          open = false
          try {
            controller.close()
          } catch {}
        }
      }
    },
    cancel: () => {
      open = false
    },
  })
  return new Response(body, { headers: { "content-type": STREAM_TYPE, "cache-control": "no-store" } })
}

const isLine = (value: unknown): value is StreamLine => {
  if (typeof value !== "object" || value === null) return false
  const line = value as Record<string, unknown>
  if (line.type === "delta") return typeof line.text === "string"
  if (line.type === "done") return "payload" in line
  return line.type === "error" && (line.failure === "model" || line.failure === "storage" || line.failure === "paused")
}

const knownCause = (line: Exclude<StreamLine, { type: "delta" }>) => {
  if (line.type !== "error" || line.cause === undefined || isModelCause(line.cause)) return line
  return {
    type: line.type,
    failure: line.failure,
    ...(line.until === undefined ? {} : { until: line.until }),
    ...(line.question ? { question: line.question } : {}),
  }
}

export const readStream = async (
  stream: ReadableStream<string>,
  onText: (text: string) => void,
  onFirst?: () => void,
): Promise<Exclude<StreamLine, { type: "delta" }> | null> => {
  const reader = stream.getReader()
  let buffer = ""
  let text = ""
  let begun = false
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return null
      buffer += value
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      const before = text
      for (const raw of lines) {
        if (raw.trim() === "") continue
        let line: unknown
        try {
          line = JSON.parse(raw)
        } catch {
          return null
        }
        if (!isLine(line)) return null
        if (line.type !== "delta") return knownCause(line)
        if (!begun) onFirst?.()
        begun = true
        text += line.text
      }
      if (text !== before) onText(text)
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}
