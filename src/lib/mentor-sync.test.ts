import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"

import { openStream, plain, settle } from "./ask-stream.fixture"
import { streamResponse } from "./mentor-stream"
import type { AnalysisRequest } from "./sentence-analysis"

const REQUEST: AnalysisRequest = {
  slug: "why-having-hobbies",
  sentenceText: "He took it off.",
  episodeName: "Why having hobbies",
  before: [],
  after: [],
}

const DONE = {
  status: "done",
  analysis: { meaning_zh: "他把它摘了。", expressions: [], grammar: [], confusables: [] },
  messages: [],
}

const fetchedWith = async (response: () => Response) => {
  vi.resetModules()
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response()),
  )
  const sync = await import("./mentor-sync")
  await (sync.analysisQuery(REQUEST).queryFn as () => Promise<unknown>)()
  return sync.wasGenerated(REQUEST.slug, REQUEST.sentenceText)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("wasGenerated", () => {
  it("is false for an analysis that was already stored", async () => {
    expect(await fetchedWith(() => plain(DONE))).toBe(false)
  })

  it("is true for an analysis that streamed on this visit", async () => {
    const streamed = () =>
      streamResponse(async send => {
        send({ type: "delta", text: '{"meaning_zh":' })
        send({ type: "done", payload: DONE })
      })
    expect(await fetchedWith(streamed)).toBe(true)
  })

  it("is true for an analysis that was pending", async () => {
    expect(await fetchedWith(() => plain({ status: "pending" }))).toBe(true)
  })

  it("is false before anything was fetched", async () => {
    vi.resetModules()
    const { wasGenerated } = await import("./mentor-sync")
    expect(wasGenerated(REQUEST.slug, REQUEST.sentenceText)).toBe(false)
  })
})

describe("a follow-up question", () => {
  const { slug, sentenceText } = REQUEST
  const asked = (id: string, question = `${id}?`) => ({ id, slug, sentenceText, question })
  const message = (id: string, content: string, stopped = false) => ({
    id,
    role: id.endsWith(":answer") ? "assistant" : "user",
    content,
    expressions: [],
    basedOn: [],
    createdAt: "2026-12-26T00:00:00.000Z",
    ...(stopped ? { stopped } : {}),
  })
  const pair = (id: string, content: string, stopped = false) => [
    message(id, `${id}?`),
    message(`${id}:answer`, content, stopped),
  ]

  const start = async (routes: Record<string, () => Response | Promise<Response>>) => {
    vi.useFakeTimers()
    vi.resetModules()
    const fetched = vi.fn(async (url: string) => routes[url]())
    vi.stubGlobal("fetch", fetched)
    const client = new QueryClient()
    vi.doMock("./query-client", () => ({ getQueryClient: () => client }))
    const sync = await import("./mentor-sync")
    const { useNotices } = await import("@/stores/notices")
    client.setQueryData(sync.analysisKey(slug, sentenceText), DONE)
    const box: string[] = []
    sync.takeReturned(slug, sentenceText, back => box.push(back.text))
    const messages = () =>
      client
        .getQueryData<{ messages: { id: string; content: string }[] }>(sync.analysisKey(slug, sentenceText))!
        .messages.map(({ id, content }) => [id, content])
    return { sync, client, box, messages, fetched, notices: useNotices, turn: () => sync.askTurn(slug, sentenceText) }
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.doUnmock("./query-client")
  })

  const ASK = "/api/mentor/ask"
  const STOP = "/api/mentor/ask/stop"
  const REREAD = "/api/mentor/analysis"
  const PROBE = "/voxbatim-glyph.svg"
  const words = (text: string) => ({ type: "delta", text: `{"answer_zh":"${text}` })

  it("keeps what was shown when stopped, and a late word never reaches the next answer", async () => {
    const first = openStream()
    const second = openStream()
    const streams = [first, second]
    const { sync, messages, turn } = await start({
      [ASK]: () => streams.shift()!.response,
      [STOP]: () => plain({ state: "stopped", messages: pair("q1", "半截", true) }),
    })
    void sync.sendQuestion(asked("q1"))
    await first.say({ type: "delta", text: "" })
    expect(turn()?.phase).toBe("thinking")
    await first.say(words("半截"))
    await sync.stopQuestion(slug, sentenceText)
    expect(turn()).toBeNull()
    void sync.sendQuestion(asked("q2"))
    await second.say(words("新"))
    await first.say({ type: "delta", text: "旧话" })
    await first.say({ type: "done", payload: { stopped: true, messages: pair("q1", "半截", true) } })
    expect(turn()).toMatchObject({ id: "q2", shown: "新" })
    await second.say({ type: "done", payload: { messages: pair("q2", "新回答") } })
    expect(messages()).toEqual([
      ["q1", "q1?"],
      ["q1:answer", "半截"],
      ["q2", "q2?"],
      ["q2:answer", "新回答"],
    ])
  })

  it("puts the question back in the box when stopped before a word", async () => {
    const { sync, box, messages, turn } = await start({
      [ASK]: () => new Promise<Response>(() => {}),
      [STOP]: () => plain({ state: "dropped" }),
    })
    void sync.sendQuestion(asked("q1"))
    await sync.stopQuestion(slug, sentenceText)
    expect(turn()).toBeNull()
    expect(box).toEqual(["q1?"])
    expect(messages()).toEqual([])
  })

  it("holds the next question until the dropped one is over, so its call is back", async () => {
    const first = openStream()
    const second = openStream()
    const streams = [first, second]
    const { sync, fetched, messages, turn } = await start({
      [ASK]: () => streams.shift()!.response,
      [STOP]: () => plain({ state: "dropped" }),
    })
    const asks = () => fetched.mock.calls.filter(([url]) => url === ASK).length
    void sync.sendQuestion(asked("q1"))
    await settle()
    await sync.stopQuestion(slug, sentenceText)
    void sync.sendQuestion(asked("q2"))
    await settle()
    expect(turn()).toMatchObject({ id: "q2", phase: "connecting" })
    expect(asks()).toBe(1)
    await first.say({ type: "done", payload: { stopped: true, messages: [] } })
    expect(asks()).toBe(2)
    await second.say({ type: "done", payload: { messages: pair("q2", "新回答") } })
    expect(messages()).toHaveLength(2)
  })

  it("goes on writing when the stop failed", async () => {
    const stream = openStream()
    const { sync, messages, turn } = await start({
      [ASK]: () => stream.response,
      [STOP]: () => new Response("{}", { status: 500 }),
      [PROBE]: () => new Response(),
    })
    void sync.sendQuestion(asked("q1"))
    await stream.say(words("半"))
    await expect(sync.stopQuestion(slug, sentenceText)).rejects.toThrow()
    expect(turn()?.phase).toBe("writing")
    await stream.say({ type: "done", payload: { messages: pair("q1", "整个") } })
    expect(messages()).toHaveLength(2)
  })

  it("holds still offline and fills in the rest once back, each message once", async () => {
    const stream = openStream()
    const answers = [
      { ...DONE, messages: [message("q1", "q1?")] },
      { ...DONE, messages: pair("q1", "整个") },
    ]
    const { sync, messages, notices, turn } = await start({
      [ASK]: () => stream.response,
      [REREAD]: () => plain(answers.shift()),
    })
    void sync.sendQuestion(asked("q1"))
    await stream.say(words("半"))
    notices.getState().setOffline(true)
    await stream.say({ type: "delta", text: "晚到" })
    expect(turn()).toMatchObject({ phase: "offline", shown: "半" })
    await stream.cut()
    notices.getState().setOffline(false)
    await settle()
    expect(turn()?.phase).toBe("recovering")
    expect(messages()).toEqual([])
    await vi.advanceTimersByTimeAsync(2100)
    expect(turn()).toBeNull()
    expect(messages()).toEqual([
      ["q1", "q1?"],
      ["q1:answer", "整个"],
    ])
  })

  it("reads again at once when only the connection was cut, and gives up a minute after the question", async () => {
    const stream = openStream()
    const { sync, messages, fetched, turn } = await start({
      [ASK]: () => stream.response,
      [PROBE]: () => new Response(),
      [REREAD]: () => plain({ ...DONE, messages: [message("q1", "q1?")] }),
    })
    void sync.sendQuestion(asked("q1"))
    await stream.say(words("半"))
    await stream.cut()
    expect(turn()?.phase).toBe("recovering")
    expect(fetched).toHaveBeenCalledWith(REREAD, expect.anything())
    await vi.advanceTimersByTimeAsync(62_000)
    expect(turn()).toBeNull()
    expect(messages()).toEqual([["q1", "q1?"]])
  })

  it("never takes a failed read for a missing answer, however long after the question", async () => {
    const stream = openStream()
    const reads = [() => new Response("{}", { status: 503 }), () => plain({ ...DONE, messages: pair("q1", "整个") })]
    const { sync, messages, notices, turn } = await start({
      [ASK]: () => stream.response,
      [REREAD]: () => reads.shift()!(),
    })
    void sync.sendQuestion(asked("q1"))
    await stream.say(words("半"))
    notices.getState().setOffline(true)
    await vi.advanceTimersByTimeAsync(90_000)
    notices.getState().setOffline(false)
    await settle()
    expect(turn()?.phase).toBe("recovering")
    await vi.advanceTimersByTimeAsync(2100)
    expect(turn()).toBeNull()
    expect(messages()).toEqual([
      ["q1", "q1?"],
      ["q1:answer", "整个"],
    ])
  })

  it("drops the held conversation after a minute of failed reads, so it is loaded afresh", async () => {
    const stream = openStream()
    const { sync, client, turn } = await start({
      [ASK]: () => stream.response,
      [PROBE]: () => new Response(),
      [REREAD]: () => new Response("{}", { status: 503 }),
    })
    void sync.sendQuestion(asked("q1"))
    await stream.say(words("半"))
    await stream.cut()
    await vi.advanceTimersByTimeAsync(64_000)
    expect(turn()).toBeNull()
    expect(client.getQueryData(sync.analysisKey(slug, sentenceText))).toBeUndefined()
  })

  it("puts a question asked with no network back in the box and never sends it again", async () => {
    const { sync, box, fetched, notices, turn } = await start({
      [ASK]: () => Promise.reject(new TypeError("Failed to fetch")),
    })
    await expect(sync.sendQuestion(asked("q1"))).rejects.toThrow()
    notices.getState().setOffline(true)
    notices.getState().setOffline(false)
    await vi.advanceTimersByTimeAsync(5000)
    expect(turn()).toBeNull()
    expect(box).toEqual(["q1?"])
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it("keeps the words of a failed answer, and Try again swaps them for one new answer", async () => {
    const first = openStream()
    const second = openStream()
    const streams = [first, second]
    const { sync, box, fetched, messages, turn } = await start({
      [ASK]: () => streams.shift()!.response,
      [PROBE]: () => new Response(),
    })
    const sent = sync.sendQuestion(asked("q1"))
    await first.say(words("半"))
    await first.say({ type: "error", failure: "model" })
    await sent
    expect(turn()).toMatchObject({ phase: "failed", failure: "model", shown: "半" })
    expect(box).toEqual([])
    void sync.retryQuestion(slug, sentenceText)
    await second.say({ type: "delta", text: "" })
    const id = turn()!.id
    expect(id).not.toBe("q1")
    expect(turn()).toMatchObject({ phase: "thinking", shown: "", question: "q1?" })
    expect(JSON.parse((fetched.mock.calls.at(-1) as unknown as [string, { body: string }])[1].body)).toMatchObject({
      id,
      question: "q1?",
    })
    await second.say({ type: "done", payload: { messages: pair(id, "整个") } })
    expect(messages()).toEqual([
      [id, `${id}?`],
      [`${id}:answer`, "整个"],
    ])
  })

  it("waits for an answer still being written when the dialog is opened after a reload", async () => {
    const reads = [[message("q1", "q1?")], [message("q1", "q1?")], pair("q1", "整个")]
    const { sync, client, turn, messages } = await start({
      [REREAD]: () => plain({ ...DONE, messages: reads.shift() }),
    })
    vi.setSystemTime(new Date("2026-12-26T00:00:05.000Z"))
    client.clear()
    await client.fetchQuery(sync.analysisQuery(REQUEST))
    expect(turn()).toMatchObject({ id: "q1", phase: "recovering" })
    await vi.advanceTimersByTimeAsync(2000)
    expect(turn()).toBeNull()
    expect(messages()).toEqual([
      ["q1", "q1?"],
      ["q1:answer", "整个"],
    ])
  })

  it("does not wait for a question asked over a minute ago", async () => {
    const { sync, client, turn, messages } = await start({
      [REREAD]: () => plain({ ...DONE, messages: [message("q1", "q1?")] }),
    })
    vi.setSystemTime(new Date("2026-12-26T00:01:05.000Z"))
    client.clear()
    await client.fetchQuery(sync.analysisQuery(REQUEST))
    expect(messages()).toEqual([["q1", "q1?"]])
    expect(turn()).toBeNull()
  })

  it("lets a failed question go once another is asked", async () => {
    const first = openStream()
    const second = openStream()
    const streams = [first, second]
    const { sync, turn } = await start({ [ASK]: () => streams.shift()!.response })
    void sync.sendQuestion(asked("q1"))
    await first.say({ type: "error", failure: "model" })
    void sync.sendQuestion(asked("q2"))
    await second.say(words("新"))
    expect(turn()).toMatchObject({ id: "q2", shown: "新" })
  })
})

describe("post", () => {
  const failureFor = async (response: Response) => {
    vi.resetModules()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response),
    )
    const sync = await import("./mentor-sync")
    const { failureOf } = await import("./mentor-exchange")
    return sync.post("/api/mentor/analysis", REQUEST, "draft").then(
      () => null,
      error => failureOf(error),
    )
  }

  it("tells a mentor that is not set up from one that failed", async () => {
    const notSetUp = { error: "not-set-up", feature: "mentor", needs: ["ANT_KEY"] }
    expect(await failureFor(Response.json(notSetUp, { status: 501 }))).toBe("not-set-up")
    expect(await failureFor(Response.json({ error: "model" }, { status: 502 }))).toBe("model")
    expect(await failureFor(Response.json({ error: "fuse" }, { status: 429 }))).toBe("fuse")
  })

  it("does not take any 501 for a missing key", async () => {
    expect(await failureFor(Response.json({ error: "something else" }, { status: 501 }))).toBe("unreachable")
  })
})
