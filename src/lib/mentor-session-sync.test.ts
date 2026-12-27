import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"

import { openStream, plain, settle } from "./ask-stream.fixture"
import type { ChatMessage } from "./mentor-panel-prompts"

const PROBE = "/voxbatim-glyph.svg"
const DAY = { dayStart: "2026-12-26T00:00:00.000Z", dayEnd: "2026-12-27T00:00:00.000Z" }

const CARD = {
  attemptId: "a1",
  lemmaKey: "rule of thumb",
  senseNo: 1,
  day: "2026-12-26",
  type: "translate" as const,
  expression: "rule of thumb",
  sentence: "As a rule of thumb, ship on Fridays.",
  sentenceZh: "经验法则是周五发布。",
  masked: "As a ____, ship on Fridays.",
  revealed: false,
  answered: { answer: "周五上线", grade: "Good", grading: null },
}

type Body = { action: string; id?: string; place: { slug: string } }

const words = (text: string) => ({ type: "delta", text: `{"answer_zh":"${text}` })
const message = (id: string, text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role: id.endsWith(":answer") ? "mentor" : "user",
  text,
  basedOn: [],
  page: null,
  createdAt: new Date().toISOString(),
  ...more,
})
const pair = (id: string, text: string, more: Partial<ChatMessage> = {}) => [
  message(id, `${id}?`),
  message(`${id}:answer`, text, more),
]

const start = async (answer: (body: Body) => Response | Promise<Response>) => {
  vi.useFakeTimers()
  vi.resetModules()
  const sent: Body[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (url === PROBE) return new Response()
      const body = JSON.parse(init!.body!) as Body
      sent.push(body)
      return answer(body)
    }),
  )
  const client = new QueryClient()
  vi.doMock("./query-client", () => ({ getQueryClient: () => client }))
  const { chatAsks, chatKey } = await import("./mentor-session-sync")
  const { usePageContext } = await import("@/stores/page-context")
  const { turnPage } = usePageContext.getState()
  const { useNotices } = await import("@/stores/notices")
  const ask = (id: string, slug = "a") => ({
    id,
    question: `${id}?`,
    scope: slug,
    place: { kind: "episode" as const, slug },
    visit: 0,
    page: null,
    fromPractice: null,
    openedAt: 1,
    answered: false,
    day: DAY,
  })
  const shown = (slug = "a") =>
    (client.getQueryData<{ id: string; text: string }[]>(chatKey(slug)) ?? []).map(({ id, text }) => [id, text])
  return { chatAsks, chatKey, turnPage, client, ask, shown, sent, notices: useNotices }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.doUnmock("./query-client")
})

describe("the panel's questions", () => {
  it("writes two conversations at once, each with its own words", async () => {
    const streams = { a: openStream(), b: openStream() }
    const { chatAsks, ask, shown } = await start(body => streams[body.place.slug as "a" | "b"].response)
    void chatAsks.send(ask("q1", "a"))
    void chatAsks.send(ask("q2", "b"))
    await streams.a.say(words("甲"))
    await streams.b.say(words("乙"))
    expect([chatAsks.turnAt("a")?.shown, chatAsks.turnAt("b")?.shown]).toEqual(["甲", "乙"])
    await streams.a.say({ type: "done", payload: { messages: pair("q1", "甲答") } })
    expect(chatAsks.turnAt("a")).toBeNull()
    expect(chatAsks.turnAt("b")?.phase).toBe("writing")
    expect(shown("a").at(-1)).toEqual(["q1:answer", "甲答"])
    expect(shown("b")).toEqual([])
  })

  it("keeps the words while a read brings only the question", async () => {
    const stream = openStream()
    const { chatAsks, chatKey, client, ask } = await start(() => stream.response)
    void chatAsks.send(ask("q1"))
    await stream.say(words("半"))
    client.setQueryData(chatKey("a"), [message("q1", "q1?")])
    await settle()
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "writing", shown: "半" })
  })

  it("never lets a read that started earlier cover the new answer", async () => {
    const stream = openStream()
    const { chatAsks, chatKey, client, ask, shown } = await start(() => stream.response)
    let late!: (messages: unknown) => void
    void chatAsks.send(ask("q1"))
    await stream.say(words("半"))
    client.setQueryData(chatKey("a"), [])
    void client
      .fetchQuery({ queryKey: chatKey("a"), queryFn: () => new Promise<unknown>(resolve => (late = resolve)) })
      .catch(() => {})
    await settle()
    await stream.say({ type: "done", payload: { messages: pair("q1", "整个") } })
    late([])
    await settle()
    expect(shown()).toHaveLength(2)
  })

  it("ends a cut-off question once the conversation's own read brings its answer", async () => {
    const stream = openStream()
    const { chatAsks, ask, shown, notices } = await start(body =>
      body.action === "read" ? plain({ messages: pair("q1", "整个") }) : stream.response,
    )
    void chatAsks.send(ask("q1"))
    await stream.say(words("半"))
    chatAsks.settle("a", pair("q1", "整个"))
    expect(chatAsks.turnAt("a")?.phase).toBe("writing")
    notices.getState().setOffline(true)
    expect(chatAsks.turnAt("a")?.phase).toBe("offline")
    chatAsks.settle("a", [message("q1", "q1?")])
    expect(chatAsks.turnAt("a")?.phase).toBe("offline")
    chatAsks.settle("a", pair("q1", "整个"))
    expect(chatAsks.turnAt("a")).toBeNull()
    expect(shown()).toHaveLength(2)
  })

  it("keeps a question asked with no network, and Try again sends it under the same id", async () => {
    const stream = openStream()
    const replies = [() => Promise.reject(new TypeError("Failed to fetch")), () => stream.response]
    const { chatAsks, ask, sent, notices } = await start(() => replies.shift()!())
    await chatAsks.send(ask("q1"))
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "failed", failure: "unreachable" })
    notices.getState().setOffline(true)
    notices.getState().setOffline(false)
    await settle()
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "failed", question: "q1?" })
    void chatAsks.retry("a")
    await stream.say(words("新"))
    expect(sent.map(body => body.id)).toEqual(["q1", "q1"])
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "writing", shown: "新" })
  })

  it("reads the answer instead when the server already has the question", async () => {
    const { chatAsks, ask, shown } = await start(body =>
      body.action === "read" ? plain({ messages: pair("q1", "整个") }) : plain({ error: "already asked" }, 400),
    )
    await chatAsks.send(ask("q1"))
    await settle()
    expect(chatAsks.turnAt("a")).toBeNull()
    expect(shown()).toEqual([
      ["q1", "q1?"],
      ["q1:answer", "整个"],
    ])
  })

  it("says it failed when the server no longer has the question", async () => {
    const stream = openStream()
    const { chatAsks, ask } = await start(body => (body.action === "read" ? plain({ messages: [] }) : stream.response))
    void chatAsks.send(ask("q1"))
    await stream.say(words("半"))
    await stream.cut()
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "failed", failure: "model", shown: "半" })
  })

  it("puts a question stopped before a word back in the box", async () => {
    let loseStop: (error: Error) => void = () => {}
    const stream = openStream()
    const { chatAsks, ask } = await start(body => {
      if (body.action === "read") return plain({ messages: [] })
      return body.action === "send" ? stream.response : new Promise<Response>((_, reject) => (loseStop = reject))
    })
    const box: string[] = []
    chatAsks.takeReturned("a", back => box.push(back.text))
    void chatAsks.send(ask("q1"))
    await stream.say({ type: "delta", text: "" })
    void chatAsks.stop("a").catch(() => {})
    await stream.cut()
    loseStop(new TypeError("Failed to fetch"))
    await settle()
    expect(chatAsks.turnAt("a")).toBeNull()
    expect(box).toEqual(["q1?"])
  })

  it("never reads back a question put in the box, nor the answer the server wrote anyway", async () => {
    const lose: ((error: Error) => void)[] = []
    const stream = openStream()
    const { chatAsks, ask, shown } = await start(body => {
      if (body.action === "read")
        return plain({ messages: [...pair("q0", "早"), ...pair("q1", "撤"), ...pair("q2", "好")] })
      return body.id === "q2" ? stream.response : new Promise<Response>((_, reject) => lose.push(reject))
    })
    void chatAsks.send(ask("q1"))
    await settle()
    void chatAsks.stop("a")
    lose.forEach(reject => reject(new TypeError("Failed to fetch")))
    await settle()
    expect(chatAsks.turnAt("a")).toBeNull()
    void chatAsks.send(ask("q2"))
    await stream.say(words("好"))
    await stream.cut()
    expect(shown().map(([id]) => id)).toEqual(["q0", "q0:answer", "q2", "q2:answer"])
  })

  it("keeps the words when the stop failed and the answer was then lost", async () => {
    const stream = openStream()
    const { chatAsks, ask } = await start(body => {
      if (body.action === "read") return plain({ messages: [] })
      return body.action === "send" ? stream.response : plain({ error: "storage unavailable" }, 503)
    })
    void chatAsks.send(ask("q1"))
    await stream.say({ type: "delta", text: "" })
    await expect(chatAsks.stop("a")).rejects.toThrow()
    await stream.say(words("半"))
    await stream.cut()
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "failed", failure: "model", shown: "半" })
  })

  it("keeps the words when Try again is pressed offline", async () => {
    const stream = openStream()
    const { chatAsks, ask } = await start(() => stream.response)
    void chatAsks.send(ask("q1"))
    await stream.say(words("半"))
    await stream.say({ type: "error", failure: "model" })
    const offline = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
    vi.stubGlobal("fetch", offline)
    await chatAsks.retry("a")
    expect(chatAsks.turnAt("a")).toMatchObject({ phase: "failed", shown: "半" })
    expect(offline.mock.calls).toEqual([[PROBE, expect.anything()]])
  })

  it("gives a retried answer its follow-ups after the panel was opened again", async () => {
    const answers = [
      () => plain({}, 502),
      (id: string) => plain({ messages: pair(id, "好", { followUps: ["And then?"] }) }),
    ]
    const { chatAsks, ask } = await start(body =>
      body.action === "read" ? plain({ messages: [] }) : answers.shift()!(body.id!),
    )
    const { useMentorPanel } = await import("@/stores/mentor-panel")
    const { useMentorSessions } = await import("@/stores/mentor-sessions")
    await chatAsks.send(ask("q1"))
    useMentorPanel.setState({ openedAt: 7 })
    await chatAsks.retry("a")
    expect(useMentorSessions.getState().followUps.a).toMatchObject({ openedAt: 7, questions: ["And then?"] })
  })

  it("asks again about the line it was asked about, but about the review card as it is now", async () => {
    const { chatAsks, ask, sent } = await start(() => plain({}, 502))
    const { usePageContext } = await import("@/stores/page-context")
    const { placeOf, scopeOf } = await import("./mentor-scope")
    const { reviewOnScreen } = await import("./mentor-page-context")
    const line = { kind: "episode" as const, slug: "a", text: "One.", occurrence: 0 }
    await chatAsks.send({ ...ask("q1"), page: line })
    usePageContext.setState({ episode: { slug: "a", text: "Nine.", occurrence: 0 } })
    await chatAsks.retry("a")
    expect(sent.at(-1)).toMatchObject({ page: line })

    vi.stubGlobal("window", { location: { pathname: "/review" } })
    vi.stubGlobal("document", { querySelector: () => null })
    const before = { ...CARD, answered: null }
    const place = placeOf("/review", before, "2026-12-26")
    const scope = scopeOf(place)
    await chatAsks.send({ ...ask("q2"), place, scope, page: { kind: "review", card: reviewOnScreen(before) } })
    usePageContext.setState({ review: CARD, reviewToday: null, captured: null })
    await chatAsks.retry(scope)
    expect(sent.at(-1)).toMatchObject({ page: { card: reviewOnScreen(CARD) } })
    expect(reviewOnScreen(CARD)).not.toEqual(reviewOnScreen(before))
  })

  it("asks again with the list as it is now", async () => {
    const { chatAsks, ask, sent } = await start(() => plain({}, 502))
    vi.stubGlobal("window", { location: { pathname: "/channels/a" }, innerWidth: 0, innerHeight: 0 })
    const list = {
      dataset: { mentorList: "channel", mentorState: "loading", mentorChannel: "a" },
      getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
      querySelectorAll: () => [],
    }
    vi.stubGlobal("document", { querySelector: () => list })
    const place = { kind: "channels" as const }
    const before = { state: "shown" as const, keys: ["one"], from: 0, total: 1 }
    const page = { kind: "channel" as const, channelSlug: "a", list: before }
    await chatAsks.send({ ...ask("q1"), place, scope: "channels", page })
    await chatAsks.retry("channels")
    expect(sent.at(-1)).toMatchObject({ place, page: { channelSlug: "a", list: { state: "loading" } } })
  })

  const onChannel = { place: { kind: "channels" as const }, scope: "channels" }

  it("lets a failed question go once its channel is left, even with Try again just pressed", async () => {
    const { chatAsks, ask, sent, turnPage } = await start(() => plain({}, 502))
    await chatAsks.send({ ...ask("q1"), ...onChannel })
    expect(chatAsks.turnAt("channels")?.phase).toBe("failed")
    const retried = chatAsks.retry("channels")
    turnPage()
    await retried
    expect(chatAsks.turnAt("channels")).toBeNull()
    expect(sent).toHaveLength(1)
  })

  it("lets a question that failed after its channel was left go at the next page", async () => {
    const stream = openStream()
    const { chatAsks, ask, turnPage } = await start(() => stream.response)
    void chatAsks.send({ ...ask("q1"), ...onChannel })
    await stream.say(words("半"))
    turnPage()
    expect(chatAsks.turnAt("channels")).toMatchObject({ shown: "半" })
    await stream.say({ type: "error", failure: "model" })
    expect(chatAsks.turnAt("channels")?.phase).toBe("failed")
    turnPage()
    expect(chatAsks.turnAt("channels")).toBeNull()
  })

  it("keeps a failed question on an episode when the page changes", async () => {
    const { chatAsks, ask, turnPage } = await start(() => plain({}, 502))
    await chatAsks.send(ask("q1"))
    turnPage()
    expect(chatAsks.turnAt("a")?.phase).toBe("failed")
  })

  it("gives an answer read back after the connection was lost its own follow-ups", async () => {
    const stream = openStream()
    const { chatAsks, ask } = await start(body =>
      body.action === "read" ? plain({ messages: pair("q1", "整个", { followUps: ["Why?"] }) }) : stream.response,
    )
    const { useMentorSessions } = await import("@/stores/mentor-sessions")
    void chatAsks.send(ask("q1"))
    await stream.say(words("半"))
    await stream.cut()
    expect(chatAsks.turnAt("a")).toBeNull()
    expect(useMentorSessions.getState().followUps.a).toMatchObject({ openedAt: 1, questions: ["Why?"] })
  })

  it("waits for an answer still being written after a reload, but not past a minute", async () => {
    const reads = [[message("q1", "q1?")], pair("q1", "整个")]
    const { chatAsks, ask, shown } = await start(() => plain({ messages: reads.shift() }))
    chatAsks.adopt(ask("q0"), Date.now() - 61_000)
    expect(chatAsks.turnAt("a")).toBeNull()
    chatAsks.adopt(ask("q1"), Date.now() - 5000)
    await settle()
    expect(chatAsks.turnAt("a")?.phase).toBe("recovering")
    await vi.advanceTimersByTimeAsync(2100)
    expect(chatAsks.turnAt("a")).toBeNull()
    expect(shown()).toHaveLength(2)
  })
})
