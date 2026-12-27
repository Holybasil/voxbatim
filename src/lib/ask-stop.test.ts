import { afterEach, describe, expect, it, vi } from "vitest"

import { type AnswerStore, answerQuestion, watchStop } from "./ask-stop"
import type { StreamLine } from "./mentor-stream"
import { type AskReply, type MentorMessage, draftReply } from "./sentence-analysis"

const message = (id: string, content: string, stopped = false): MentorMessage => ({
  id,
  role: id.endsWith(":answer") ? "assistant" : "user",
  content,
  expressions: [],
  basedOn: [],
  createdAt: "2026-12-26T00:00:00.000Z",
  ...(stopped ? { stopped } : {}),
})

const QUESTION = message("q1", "why?")
const REPLY: AskReply = { entries_to_give: [], answer_zh: "整个回答", expressions: [], based_on: [] }

type Row = { state: "writing" | "dropped" | "stopped" | "done"; content: string }

const memory = () => {
  const held = { question: true, count: 1, answer: null as Row | null }
  const dropQuestion = () => {
    if (held.question) held.count -= 1
    held.question = false
  }
  const store: AnswerStore<MentorMessage> = {
    isStopped: async () =>
      held.answer?.state === "dropped" || held.answer?.state === "stopped" ? held.answer.state : null,
    claim: async () => {
      if (held.answer) return false
      held.answer = { state: "writing", content: "" }
      return true
    },
    finish: async content => {
      if (held.answer && held.answer.state !== "writing") return null
      held.answer = { state: "done", content }
      return message("q1:answer", content)
    },
    settleStopped: async sent => {
      if (held.answer?.state !== "stopped") return null
      held.answer.content ||= sent
      return message("q1:answer", held.answer.content, true)
    },
    drop: async () => {
      dropQuestion()
      held.answer = null
    },
    finished: async () => (held.answer?.state === "done" ? message("q1:answer", held.answer.content) : null),
    fail: async refund => {
      if (held.answer && held.answer.state !== "writing") return
      held.answer = null
      held.question = false
      if (refund) held.count -= 1
    },
  }
  const stop = (text: string) => {
    if (held.answer?.state === "writing") held.answer = { state: "stopped", content: text }
    else if (!held.answer) {
      held.answer = { state: "dropped", content: "" }
      dropQuestion()
    }
  }
  return { held, store, stop }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

const cancelled = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new Error("aborted"))
    signal.addEventListener("abort", () => reject(new Error("aborted")))
  })

const run = async (
  store: AnswerStore<MentorMessage>,
  ask: Parameters<typeof answerQuestion<AskReply, MentorMessage>>[0]["ask"],
) => {
  const lines: StreamLine[] = []
  await answerQuestion({
    store,
    question: QUESTION,
    ask,
    draft: draftReply,
    settle: reply => ({ text: reply.answer_zh, body: {} }),
    send: line => lines.push(line),
    everyMs: 1,
  })
  return { lines, last: lines.at(-1) }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("answerQuestion", () => {
  it("opens with an empty line, claims the answer before its first visible word, and stores it whole", async () => {
    const { held, store } = memory()
    const { lines } = await run(store, async onText => {
      onText('{"answer_zh":"', false)
      onText("整", true)
      onText("个", true)
      expect(held.answer?.state).toBe("writing")
      return REPLY
    })
    expect(lines.slice(0, -1)).toEqual(["", '{"answer_zh":"', "整", "个"].map(text => ({ type: "delta", text })))
    expect(lines.at(-1)).toMatchObject({ type: "done", payload: { messages: [QUESTION, { content: "整个回答" }] } })
    expect(held).toMatchObject({ question: true, count: 1, answer: { state: "done" } })
  })

  it("never calls the model when the stop came first, and gives the call back once", async () => {
    const { held, store } = memory()
    held.answer = { state: "dropped", content: "" }
    const ask = vi.fn()
    const { last } = await run(store, ask)
    expect(ask).not.toHaveBeenCalled()
    expect(last).toEqual({ type: "done", payload: { stopped: true, messages: [] } })
    expect(held).toEqual({ question: false, count: 0, answer: null })
  })

  it("answers all the same when the first look for a stop fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { held, store } = memory()
    const isStopped = vi.fn(store.isStopped).mockRejectedValueOnce(new Error("down"))
    const { last } = await run({ ...store, isStopped }, async () => REPLY)
    expect(last).toMatchObject({ type: "done", payload: { messages: [QUESTION, { content: "整个回答" }] } })
    expect(held).toMatchObject({ question: true, count: 1 })
  })

  it("cancels the model when stopped while thinking, and gives the call back once", async () => {
    const { held, store, stop } = memory()
    const { last } = await run(store, async (onText, signal) => {
      onText('{"entries_to_give":[', false)
      stop("")
      return cancelled(signal)
    })
    expect(last).toEqual({ type: "done", payload: { stopped: true, messages: [] } })
    expect(held).toEqual({ question: false, count: 0, answer: null })
  })

  it("sends no visible word once the stop holds the answer's place", async () => {
    const { held, store, stop } = memory()
    const slow: AnswerStore<MentorMessage> = { ...store, isStopped: async () => (held.count === 0 ? "dropped" : null) }
    const { lines, last } = await run(slow, async (onText, signal) => {
      stop("")
      onText('{"answer_zh":"整', true)
      return cancelled(signal)
    })
    expect(lines).toHaveLength(2)
    expect(last).toEqual({ type: "done", payload: { stopped: true, messages: [] } })
    expect(held.count).toBe(0)
  })

  it("keeps the call counted when words were sent though the page had none yet, and fills them in", async () => {
    const { held, store, stop } = memory()
    const { last } = await run(store, async (onText, signal) => {
      onText('{"answer_zh":"整个', true)
      await tick()
      stop("")
      return cancelled(signal)
    })
    expect(last).toMatchObject({ payload: { stopped: true, messages: [QUESTION, { content: "整个", stopped: true }] } })
    expect(held).toMatchObject({ question: true, count: 1 })
  })

  it("keeps the words the page showed when it finishes just after the stop", async () => {
    const { held, store, stop } = memory()
    const { last } = await run(store, async onText => {
      onText('{"answer_zh":"整个', true)
      await tick()
      stop("整")
      return REPLY
    })
    expect(last).toMatchObject({ payload: { stopped: true, messages: [QUESTION, { content: "整" }] } })
    expect(held.answer).toEqual({ state: "stopped", content: "整" })
  })

  it("takes a failed question away, and gives the call back only when no word was shown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const silent = memory()
    const { last } = await run(silent.store, async onText => {
      onText('{"entries_to_give":[', false)
      throw new Error("down")
    })
    expect(last).toEqual({ type: "error", failure: "model" })
    expect(silent.held).toEqual({ question: false, count: 0, answer: null })
    const begun = memory()
    await run(begun.store, async onText => {
      onText('{"answer_zh":"整', true)
      throw new Error("down")
    })
    expect(begun.held).toEqual({ question: false, count: 1, answer: null })
  })

  it("counts as stopped when the model failed just after the stop", async () => {
    const { held, store, stop } = memory()
    const { last } = await run(store, async onText => {
      onText('{"answer_zh":"整个', true)
      await tick()
      stop("整")
      throw new Error("down")
    })
    expect(last).toMatchObject({ payload: { stopped: true, messages: [QUESTION, { content: "整" }] } })
    expect(held).toMatchObject({ question: true, count: 1, answer: { state: "stopped" } })
  })

  it("counts as answered when the answer was stored but the reply was lost", async () => {
    const { held, store } = memory()
    const lost: AnswerStore<MentorMessage> = {
      ...store,
      finish: async (text, body) => {
        await store.finish(text, body)
        throw new Error("connection lost")
      },
    }
    const { last } = await run(lost, async () => REPLY)
    expect(last).toMatchObject({ type: "done", payload: { messages: [QUESTION, { content: "整个回答" }] } })
    expect(held).toMatchObject({ question: true, count: 1 })
  })

  it("takes the question away when the answer could not be stored", async () => {
    const { held, store } = memory()
    const down = { ...store, finish: () => Promise.reject(new Error("down")) }
    await expect(run(down, async () => REPLY)).rejects.toThrow("down")
    expect(held).toEqual({ question: false, count: 0, answer: null })
  })
})

describe("watchStop", () => {
  it("never asks again before the last check answered, and says a stop once", async () => {
    vi.useFakeTimers()
    let answer: (stop: "stopped" | null) => void = () => {}
    const check = vi.fn(() => new Promise<"stopped" | null>(resolve => (answer = resolve)))
    const onStop = vi.fn()
    watchStop(check, onStop, 500)
    await vi.advanceTimersByTimeAsync(2000)
    expect(check).toHaveBeenCalledTimes(1)
    answer(null)
    await vi.advanceTimersByTimeAsync(500)
    expect(check).toHaveBeenCalledTimes(2)
    answer("stopped")
    await vi.advanceTimersByTimeAsync(2000)
    expect(check).toHaveBeenCalledTimes(2)
    expect(onStop).toHaveBeenCalledExactlyOnceWith("stopped")
    vi.useRealTimers()
  })
})
