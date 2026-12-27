import { describe, expect, it } from "vitest"

import {
  type AskPhase,
  answerIdOf,
  canRetry,
  canStop,
  drawnTurn,
  failed,
  isAnswering,
  received,
  resumed,
  sendButton,
  showsDots,
  startedTurn,
  stopping,
  withReturned,
} from "./ask-phase"

const turn = startedTurn("q1", "why?", 0)

describe("an ask's phases", () => {
  it("connects, thinks once the server has the question, writes from the first word", () => {
    expect(turn.phase).toBe("connecting")
    expect(received(turn, "").phase).toBe("thinking")
    expect(received(received(turn, ""), "这").phase).toBe("writing")
  })

  it("holds the words on screen while stopping, and catches up when the stop failed", () => {
    const held = received(stopping(received(turn, "这个")), "这个词")
    expect(held).toMatchObject({ phase: "stopping", shown: "这个" })
    expect(resumed(held)).toMatchObject({ phase: "writing", shown: "这个词" })
  })

  it("ignores words that arrive once offline", () => {
    const offline = { ...received(turn, "这个"), phase: "offline" as const }
    expect(received(offline, "这个词")).toBe(offline)
  })

  it("gives each phase its button and dots", () => {
    const at = (phase: AskPhase) => ({ ...turn, phase })
    const row = (phase: AskPhase) => [sendButton(at(phase)), canStop(at(phase)), showsDots(at(phase))]
    expect(sendButton(null)).toBe("send")
    expect(row("connecting")).toEqual(["connecting", true, false])
    expect(row("thinking")).toEqual(["stop", true, true])
    expect(row("writing")).toEqual(["stop", true, true])
    expect(row("stopping")).toEqual(["stopping", false, false])
    expect(row("offline")).toEqual(["blocked", false, false])
    expect(row("recovering")).toEqual(["blocked", false, true])
    expect(row("failed")).toEqual(["send", false, false])
  })
})

describe("a failed ask", () => {
  it("keeps its words and no longer counts as being answered", () => {
    const held = failed(received(turn, "半截"), "model")
    expect(held).toMatchObject({ shown: "半截", failure: "model" })
    expect(isAnswering(held)).toBe(false)
    expect(received(held, "晚到")).toBe(held)
  })

  it("offers Try again unless the day's calls are used up or the mentor is not set up", () => {
    expect((["model", "storage", "unreachable"] as const).map(failure => canRetry(failed(turn, failure)))).toEqual([
      true,
      true,
      true,
    ])
    expect((["fuse", "not-set-up"] as const).map(failure => canRetry(failed(turn, failure)))).toEqual([false, false])
  })
})

describe("drawnTurn", () => {
  const question = { id: turn.id }
  const answer = { id: answerIdOf(turn.id) }

  it("draws the words under a question a read already brought, and nothing once the answer is there", () => {
    const writing = received(turn, "半截")
    expect(drawnTurn(writing, [])).toMatchObject({ asked: false, shown: "半截" })
    expect(drawnTurn(writing, [question])).toMatchObject({ asked: true, shown: "半截" })
    expect(drawnTurn(writing, [question, answer])).toBeNull()
  })

  it("leaves a failed question the server has to the stored conversation", () => {
    expect(drawnTurn(failed(turn, "unreachable"), [])).not.toBeNull()
    expect(drawnTurn(failed(turn, "unreachable"), [question])).toBeNull()
  })
})

describe("withReturned", () => {
  it("puts a question back above a draft, or only into an empty box", () => {
    expect(withReturned(" ", { text: "why?", onlyIfEmpty: false })).toBe("why?")
    expect(withReturned("next", { text: "why?", onlyIfEmpty: false })).toBe("why?\nnext")
    expect(withReturned("next", { text: "why?", onlyIfEmpty: true })).toBe("next")
  })
})
