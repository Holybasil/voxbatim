import type { StreamLine } from "./mentor-stream"
import { parsePartialJson } from "./partial-json"

const STOP_POLL_MS = 500

export const UNSEEN = "stopped before anything showed"
const SEEN = "stopped part way"

export interface AnswerStore<M> {
  isStopped: () => Promise<"dropped" | "stopped" | null>
  claim: () => Promise<boolean>
  finish: (text: string, body: Record<string, unknown>) => Promise<M | null>
  finished: () => Promise<M | null>
  settleStopped: (sent: string) => Promise<M | null>
  drop: () => Promise<void>
  fail: (refund: boolean) => Promise<void>
}

export const watchStop = (
  check: AnswerStore<unknown>["isStopped"],
  onStop: (stop: "dropped" | "stopped") => void,
  everyMs = STOP_POLL_MS,
) => {
  let checking = false
  let ended = false
  const end = () => {
    ended = true
    clearInterval(timer)
  }
  const timer = setInterval(async () => {
    if (checking) return
    checking = true
    try {
      const stop = await check()
      if (stop && !ended) {
        end()
        onStop(stop)
      }
    } catch (error) {
      console.error("mentor ask stop check:", error)
    } finally {
      checking = false
    }
  }, everyMs)
  return end
}

const claimedSender = (claim: AnswerStore<unknown>["claim"], send: (text: string) => void, refused: () => void) => {
  let sent = ""
  let held: string[] = []
  let state: "unseen" | "claiming" | "open" | "closed" = "unseen"
  let claiming: Promise<void> = Promise.resolve()
  const pass = (text: string) => {
    sent += text
    send(text)
  }
  return {
    push: (text: string, visible: boolean) => {
      if (state === "closed") return
      if (state === "open" || (state === "unseen" && !visible)) return pass(text)
      held.push(text)
      if (state === "claiming") return
      state = "claiming"
      claiming = claim()
        .catch((error: unknown) => {
          console.error("mentor ask claim:", error)
          return true
        })
        .then(claimed => {
          if (state !== "claiming") return
          state = claimed ? "open" : "closed"
          if (!claimed) return refused()
          const waiting = held
          held = []
          waiting.forEach(pass)
        })
    },
    close: () => {
      state = "closed"
    },
    settled: () => claiming,
    sent: () => sent,
  }
}

export const answerQuestion = async <Reply, M>({
  store,
  question,
  ask,
  draft,
  settle,
  send,
  everyMs,
}: {
  store: AnswerStore<M>
  question: M
  ask: (onText: (delta: string, visible: boolean) => void, signal: AbortSignal) => Promise<Reply>
  draft: (partial: unknown) => string
  settle: (reply: Reply) => { text: string; body: Record<string, unknown> }
  send: (line: StreamLine) => void
  everyMs?: number
}) => {
  const abort = new AbortController()
  let shown = false
  const sender = claimedSender(
    store.claim,
    text => send({ type: "delta", text }),
    () => abort.abort(UNSEEN),
  )

  const endStopped = async (stop: "dropped" | "stopped") => {
    sender.close()
    if (stop === "dropped") {
      await store.drop()
      return send({ type: "done", payload: { stopped: true, messages: [] } })
    }
    const answer = await store.settleStopped(draft(parsePartialJson(sender.sent())))
    send({ type: "done", payload: { stopped: true, messages: answer ? [question, answer] : [question] } })
  }

  const stopNow = () =>
    store.isStopped().catch((error: unknown) => {
      console.error("mentor ask stop check:", error)
      return null
    })

  const failed = () => store.fail(!shown).catch((error: unknown) => console.error("mentor ask failure:", error))

  send({ type: "delta", text: "" })
  const early = await stopNow()
  if (early) return endStopped(early)

  let reply: Reply
  const unwatch = watchStop(
    store.isStopped,
    stop => {
      sender.close()
      abort.abort(stop === "dropped" ? UNSEEN : SEEN)
    },
    everyMs,
  )
  try {
    reply = await ask((delta, visible) => {
      shown ||= visible
      sender.push(delta, visible)
    }, abort.signal)
  } catch (error) {
    unwatch()
    if (abort.signal.aborted) return endStopped(abort.signal.reason === UNSEEN ? "dropped" : "stopped")
    await sender.settled()
    const late = await stopNow()
    if (late) return endStopped(late)
    console.error("mentor ask model:", error)
    await failed()
    return send({ type: "error", failure: "model" })
  } finally {
    unwatch()
  }

  await sender.settled()
  const { text, body } = settle(reply)
  const done = (answer: M) => send({ type: "done", payload: { messages: [question, answer] } })
  let answer: M | null
  try {
    answer = await store.finish(text, body)
  } catch (error) {
    const stored = await store.finished().catch(() => null)
    if (stored) return done(stored)
    await failed()
    throw error
  }
  if (answer) return done(answer)
  const late = await store.isStopped()
  if (!late) throw new Error("the answer was neither stored nor stopped")
  await endStopped(late)
}
