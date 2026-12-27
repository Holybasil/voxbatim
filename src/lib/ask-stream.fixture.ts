import { vi } from "vitest"

export const plain = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

export const settle = () => vi.advanceTimersByTimeAsync(10)

export const openStream = () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: c => void (controller = c) })
  return {
    response: new Response(body, { headers: { "content-type": "application/x-ndjson" } }),
    say: async (line: unknown) => {
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`))
      await settle()
    },
    cut: async () => {
      controller.error(new Error("connection lost"))
      await settle()
    },
  }
}
