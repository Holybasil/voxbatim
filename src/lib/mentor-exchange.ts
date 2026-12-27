import { markPaused, markReachable } from "@/stores/notices"

import { isPausedDay, pausedUntilOf } from "./db-paused"
import { STREAM_TYPE, readStream } from "./mentor-stream"
import type { ModelCause } from "./model-cause"
import { notSetUpOf } from "./not-set-up"
import { json, recheckSession } from "./pull"
import type { MentorMessage } from "./sentence-analysis"

export const USED_UP = "The mentor has done all it can for today."
export const FAILED = "Hmm, that didn’t work."

export type MentorFailure =
  "signed-out" | "fuse" | "not-set-up" | "changed" | "model" | "storage" | "paused" | "no-analysis" | "unreachable"

export class MentorError extends Error {
  readonly failure: MentorFailure
  readonly question: MentorMessage | null
  readonly modelCause: ModelCause | null
  readonly threw: boolean
  readonly until: string | null

  constructor(
    failure: MentorFailure,
    question: MentorMessage | null = null,
    modelCause: ModelCause | null = null,
    threw = false,
    until: string | null = null,
  ) {
    super(failure)
    this.failure = failure
    this.question = question
    this.modelCause = modelCause
    this.threw = threw
    this.until = until
  }
}

export class AlreadyAsked extends MentorError {
  constructor() {
    super("unreachable")
  }
}

const FAILURE_BY_STATUS: Record<number, MentorFailure> = {
  401: "signed-out",
  409: "no-analysis",
  429: "fuse",
  502: "model",
  503: "storage",
}

export const isMessage = (value: unknown): value is MentorMessage => {
  if (typeof value !== "object" || value === null) return false
  const message = value as Record<string, unknown>
  return (
    typeof message.id === "string" &&
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    Array.isArray(message.expressions) &&
    typeof message.createdAt === "string"
  )
}

export interface Listening {
  onText?: (text: string) => void
  onFirst?: () => void
  signal?: AbortSignal
}

export const exchange = async (endpoint: string, body: unknown, listening: Listening = {}): Promise<unknown> => {
  let response: Response
  try {
    response = await fetch(endpoint, { ...json("POST", body), signal: listening.signal })
  } catch {
    throw new MentorError("unreachable", null, null, true)
  }
  if (response.ok && response.body && response.headers.get("content-type")?.startsWith(STREAM_TYPE)) {
    let last: Awaited<ReturnType<typeof readStream>>
    try {
      last = await readStream(
        response.body.pipeThrough(new TextDecoderStream()),
        listening.onText ?? (() => {}),
        listening.onFirst,
      )
    } catch {
      throw new MentorError("unreachable")
    }
    if (last?.type === "done") {
      markReachable()
      return last.payload
    }
    const question = last?.question
    const until = last?.failure === "paused" && isPausedDay(last.until) ? last.until : null
    if (until) markPaused(until)
    throw new MentorError(
      last?.failure === "paused" && !until ? "storage" : (last?.failure ?? "unreachable"),
      isMessage(question) ? question : null,
      last?.type === "error" ? (last.cause ?? null) : null,
      false,
      until,
    )
  }
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {}
  if (!response.ok) {
    const { question, error } = (payload ?? {}) as { question?: unknown; error?: unknown }
    if (response.status === 401) recheckSession()
    if (response.status === 400 && error === "already asked") throw new AlreadyAsked()
    const until = response.status === 503 ? pausedUntilOf(payload) : null
    if (until) {
      markPaused(until)
      throw new MentorError("paused", isMessage(question) ? question : null, null, false, until)
    }
    const failure = notSetUpOf(response.status, payload)
      ? "not-set-up"
      : response.status === 400 && error === "unknown sentence"
        ? "changed"
        : FAILURE_BY_STATUS[response.status]
    throw new MentorError(failure ?? "unreachable", isMessage(question) ? question : null)
  }
  markReachable()
  return payload
}

export const failureOf = (error: unknown): MentorFailure =>
  error instanceof MentorError ? error.failure : "unreachable"

export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
