import type { MentorFailure } from "./mentor-exchange"

export type AskPhase = "connecting" | "thinking" | "writing" | "stopping" | "offline" | "recovering" | "failed"

export interface AskTurn {
  id: string
  question: string
  askedAt: number
  phase: AskPhase
  resume: AskPhase
  answer: string
  shown: string
  cut: boolean
  stopAsked: boolean
  failure: MentorFailure | null
}

export interface Returned {
  text: string
  onlyIfEmpty: boolean
}

const LIVE: readonly AskPhase[] = ["connecting", "thinking", "writing"]

export const canStop = (turn: AskTurn | null) => turn !== null && LIVE.includes(turn.phase)

export const startedTurn = (id: string, question: string, askedAt: number): AskTurn => ({
  id,
  question,
  askedAt,
  phase: "connecting",
  resume: "connecting",
  answer: "",
  shown: "",
  cut: false,
  stopAsked: false,
  failure: null,
})

export const failed = (turn: AskTurn, failure: MentorFailure): AskTurn => ({ ...turn, phase: "failed", failure })

export const isAnswering = (turn: AskTurn | null) => turn !== null && turn.phase !== "failed"

export const canRetry = (turn: AskTurn) =>
  turn.phase === "failed" && turn.failure !== "fuse" && turn.failure !== "not-set-up"

export const received = (turn: AskTurn, answer: string): AskTurn => {
  const phase = answer === "" ? "thinking" : "writing"
  if (canStop(turn)) return { ...turn, phase, resume: phase, answer, shown: answer }
  return turn.phase === "stopping" ? { ...turn, resume: phase, answer } : turn
}

export const stopping = (turn: AskTurn): AskTurn => ({
  ...turn,
  phase: "stopping",
  resume: turn.phase,
  stopAsked: true,
})

export const resumed = (turn: AskTurn): AskTurn =>
  turn.phase === "stopping" ? { ...turn, phase: turn.resume, shown: turn.answer } : turn

export const sendButton = (turn: AskTurn | null): "send" | "blocked" | "connecting" | "stop" | "stopping" => {
  switch (turn?.phase) {
    case undefined:
    case "failed":
      return "send"
    case "connecting":
    case "stopping":
      return turn!.phase as "connecting" | "stopping"
    case "thinking":
    case "writing":
      return "stop"
    default:
      return "blocked"
  }
}

export const showsStop = (turn: AskTurn | null) => {
  const button = sendButton(turn)
  return button !== "send" && button !== "blocked"
}

export const answerIdOf = (id: string) => `${id}:answer`

export const drawnTurn = (turn: AskTurn | null, messages: readonly { id: string }[]) => {
  if (turn === null) return null
  const stored = new Set(messages.map(message => message.id))
  const asked = stored.has(turn.id)
  if (stored.has(answerIdOf(turn.id)) || (asked && turn.phase === "failed")) return null
  return { ...turn, asked }
}

export const conversationEnd = (turn: AskTurn | null, messages: readonly { id: string; role: string }[]) => {
  const pending = drawnTurn(turn, messages)
  return {
    pending,
    unanswered: pending === null && messages.at(-1)?.role === "user",
    latestUser: !pending || pending.asked ? messages.findLastIndex(message => message.role === "user") : -1,
  }
}

export const showsDots = (turn: AskTurn) =>
  turn.phase === "thinking" || turn.phase === "writing" || turn.phase === "recovering"

export const withReturned = (draft: string, { text, onlyIfEmpty }: Returned) => {
  if (draft.trim() === "") return text
  return onlyIfEmpty ? draft : `${text}\n${draft}`
}
