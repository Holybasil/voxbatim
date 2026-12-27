import { notifyManager } from "@tanstack/react-query"

import { useSyncExternalStore } from "react"

import { checkNetwork, useNotices } from "@/stores/notices"

import type { StopOutcome } from "./answer-rows"
import {
  type AskTurn,
  type Returned,
  answerIdOf,
  canStop,
  failed,
  isAnswering,
  received,
  resumed,
  startedTurn,
  stopping,
} from "./ask-phase"
import { AlreadyAsked, type Listening, MentorError, type MentorFailure, failureOf, wait } from "./mentor-exchange"
import { parsePartialJson } from "./partial-json"
import { newId } from "./units-store"

const REREAD_MS = 2000
export const REREAD_FOR_MS = 60_000
const STOP_DEADLINE_MS = 10_000
const JUST_ANSWERED_MS = 500
const REFUND_WAIT_MS = 5000

export interface Asked {
  id: string
  question: string
}

interface AskHost<R extends Asked, M extends { id: string }> {
  keyOf: (request: R) => string
  ask: (request: R, listening: Listening) => Promise<unknown>
  stop: (request: R, text: string, signal: AbortSignal) => Promise<unknown>
  draft: (partial: unknown) => string
  isMessage: (value: unknown) => value is M
  put: (request: R, messages: M[]) => void
  drop: (request: R) => void
  read: ((request: R) => Promise<M[] | null>) | null
  reload?: (request: R) => void
  reread?: () => void
  renew?: (request: R) => R
  staysFailed: (failure: MentorFailure) => boolean
}

export const mergeMessages = <M extends { id: string }>(held: readonly M[], messages: readonly M[]) => {
  const fresh = new Map(messages.map(message => [message.id, message]))
  const known = new Set(held.map(message => message.id))
  return [
    ...held.map(message => fresh.get(message.id) ?? message),
    ...messages.filter(message => !known.has(message.id)),
  ]
}

export const createAskTurns = <R extends Asked, M extends { id: string }>(host: AskHost<R, M>) => {
  const turns = new Map<string, { request: R; turn: AskTurn }>()
  const listeners = new Set<() => void>()
  const returned = new Map<string, Returned>()
  const boxes = new Map<string, (returned: Returned) => void>()
  const answeredAt = new Map<string, number>()
  const rereading = new Map<string, symbol>()
  const withdrawn = new Set<string>()
  const sending = new Map<string, Promise<void>>()
  let refunding: Promise<unknown> = Promise.resolve()
  let watching = false

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const changed = () => notifyManager.schedule(() => listeners.forEach(listener => listener()))

  const turnOf = (request: R) => {
    const turn = turns.get(host.keyOf(request))?.turn
    return turn?.id === request.id ? turn : null
  }

  const change = (request: R, next: (turn: AskTurn) => AskTurn) => {
    const turn = turnOf(request)
    if (!turn) return
    turns.set(host.keyOf(request), { request, turn: next(turn) })
    changed()
  }

  const clear = (key: string) => {
    const held = turns.get(key)
    if (!held) return
    turns.delete(key)
    rereading.delete(held.request.id)
    changed()
  }

  const end = (request: R) => {
    if (turnOf(request)) clear(host.keyOf(request))
  }

  const giveBack = (request: R, onlyIfEmpty = false) => {
    const back = { text: request.question, onlyIfEmpty }
    const box = boxes.get(host.keyOf(request))
    if (box) box(back)
    else returned.set(host.keyOf(request), back)
  }

  const withdraw = (request: R) => {
    withdrawn.add(request.id).add(answerIdOf(request.id))
    host.drop(request)
    giveBack(request)
    end(request)
  }

  const fail = (request: R, failure: MentorFailure) => {
    if (failure === "unreachable") void checkNetwork()
    else host.drop(request)
    change(request, turn => failed(turn, failure))
  }

  const finish = (request: R, messages: M[]) => {
    if (messages.length === 0) return withdraw(request)
    host.put(request, messages)
    end(request)
  }

  const goOffline = (request: R) => {
    if (host.read) change(request, turn => ({ ...turn, phase: "offline" }))
    else fail(request, "unreachable")
  }

  const reread = async (request: R, read: NonNullable<typeof host.read>) => {
    const round = Symbol(request.id)
    rereading.set(request.id, round)
    const startedAt = Date.now()
    change(request, turn => ({ ...turn, phase: "recovering" }))
    const current = () => {
      const turn = turnOf(request)
      return turn?.phase === "recovering" && rereading.get(request.id) === round ? turn : null
    }
    for (let turn = current(); turn; turn = current()) {
      const last = Date.now() - turn.askedAt >= REREAD_FOR_MS
      let messages: M[] | null = null
      try {
        messages = await read(request)
      } catch (error) {
        if (failureOf(error) === "unreachable" && !(await checkNetwork())) {
          if (current()) goOffline(request)
          return
        }
      }
      if (!current()) return
      if (messages) {
        const ids = new Set(messages.map(message => message.id))
        if (!ids.has(request.id)) {
          if (turn.stopAsked && turn.shown === "") withdraw(request)
          else fail(request, "model")
        } else if (last || ids.has(answerIdOf(request.id))) finish(request, messages)
      } else if (Date.now() - startedAt >= REREAD_FOR_MS) {
        end(request)
        host.reload?.(request)
      }
      if (!current()) return host.reread?.()
      await wait(REREAD_MS)
    }
  }

  const catchUp = async (request: R) => {
    if (!host.read) return fail(request, "unreachable")
    change(request, turn => ({ ...turn, phase: "recovering" }))
    const reachable = await checkNetwork()
    if (turnOf(request)?.phase !== "recovering") return
    if (reachable) await reread(request, host.read)
    else goOffline(request)
  }

  const watchNetwork = () => {
    if (watching) return
    watching = true
    useNotices.subscribe((state, before) => {
      if (state.offline === before.offline) return
      for (const { request, turn } of [...turns.values()]) {
        if (!isAnswering(turn)) continue
        if (!state.offline) {
          if (turn.phase === "offline" && host.read) void reread(request, host.read)
        } else if (turn.phase === "connecting") {
          if (host.staysFailed("unreachable")) fail(request, "unreachable")
          else withdraw(request)
        } else if (turn.phase !== "stopping") goOffline(request)
      }
    })
  }

  const listeningTo = (request: R) => {
    const turn = turnOf(request)
    return turn !== null && isAnswering(turn) && turn.phase !== "offline" && turn.phase !== "recovering"
  }

  const refunded = () => Promise.race([refunding, wait(REFUND_WAIT_MS)])

  const exchangeQuestion = async (request: R) => {
    await refunded()
    if (!turnOf(request)) return
    try {
      const reply = (await host.ask(request, {
        onFirst: () => change(request, turn => received(turn, "")),
        onText: text => change(request, turn => received(turn, host.draft(parsePartialJson(text)))),
      })) as { messages?: unknown; stopped?: unknown } | null
      if (!listeningTo(request)) return
      const messages = Array.isArray(reply?.messages) ? reply.messages.filter(host.isMessage) : []
      if (messages.length === 0 && reply?.stopped !== true) throw new MentorError("unreachable")
      if (canStop(turnOf(request))) answeredAt.set(host.keyOf(request), Date.now())
      finish(request, messages)
    } catch (error) {
      if (!listeningTo(request)) return
      const turn = turnOf(request)!
      const failure = failureOf(error)
      if (error instanceof AlreadyAsked || (failure === "unreachable" && turn.phase !== "connecting")) {
        if (turn.phase === "stopping") change(request, held => ({ ...held, cut: true }))
        else void catchUp(request)
        return
      }
      if (host.staysFailed(failure)) {
        if (turn.phase === "stopping" && turn.shown === "") withdraw(request)
        else fail(request, failure)
        return
      }
      const stored = error instanceof MentorError && host.isMessage(error.question) ? error.question : null
      if (stored) host.put(request, [stored])
      giveBack(request, stored !== null)
      end(request)
      throw error
    }
  }

  const start = (request: R, askedAt: number) => {
    watchNetwork()
    turns.set(host.keyOf(request), { request, turn: startedTurn(request.id, request.question, askedAt) })
    changed()
  }

  const send = (request: R) => {
    start(request, Date.now())
    const sent = exchangeQuestion(request)
    sending.set(
      host.keyOf(request),
      sent.catch(() => {}),
    )
    return sent
  }

  const retry = async (key: string) => {
    if (!(await checkNetwork())) return
    const held = turns.get(key)
    if (!held || held.turn.phase !== "failed") return
    const request = host.renew?.(held.request) ?? held.request
    const mayBeStored = held.turn.failure === "unreachable" && host.read !== null
    await send(mayBeStored ? request : { ...request, id: newId() })
  }

  const adopt = (request: R, askedAt: number) => {
    if (!host.read || isAnswering(turns.get(host.keyOf(request))?.turn ?? null)) return
    if (Date.now() - askedAt >= REREAD_FOR_MS) return
    start(request, askedAt)
    void reread(request, host.read)
  }

  const settle = (key: string, messages: M[]) => {
    const held = turns.get(key)
    if (!held || !isAnswering(held.turn) || listeningTo(held.request)) return
    if (messages.some(message => message.id === answerIdOf(held.request.id))) finish(held.request, messages)
  }

  const isOutcome = (value: unknown): value is StopOutcome<M> => {
    if (typeof value !== "object" || value === null) return false
    const { state, messages } = value as { state?: unknown; messages?: unknown }
    if (state === "dropped" || state === "stopping") return true
    return (state === "stopped" || state === "done") && Array.isArray(messages) && messages.every(host.isMessage)
  }

  const isStopping = (request: R) => turnOf(request)?.phase === "stopping"

  const stopFailed = async (request: R, error: unknown) => {
    const reachable = failureOf(error) !== "unreachable" || (await checkNetwork())
    const turn = turnOf(request)
    if (turn?.phase !== "stopping") return
    if (reachable && !turn.cut) {
      change(request, resumed)
      throw error
    }
    if (turn.resume === "connecting") withdraw(request)
    else void catchUp(request)
  }

  const stop = async (key: string) => {
    const held = turns.get(key)
    if (!held || !canStop(held.turn)) return
    const { request, turn } = held
    change(request, stopping)
    let outcome: unknown
    try {
      outcome = await host.stop(request, turn.shown, AbortSignal.timeout(STOP_DEADLINE_MS))
      if (!isOutcome(outcome)) throw new MentorError("storage")
    } catch (error) {
      return stopFailed(request, error)
    }
    if (outcome.state === "dropped") refunding = sending.get(key) ?? refunding
    if (!isStopping(request)) return
    if (outcome.state !== "stopping") return finish(request, outcome.state === "dropped" ? [] : outcome.messages)
    if (turnOf(request)?.cut) return void catchUp(request)
    setTimeout(() => {
      if (isStopping(request)) void catchUp(request)
    }, STOP_DEADLINE_MS)
  }

  const turnAt = (key: string) => turns.get(key)?.turn ?? null

  const requestAt = (key: string) => turns.get(key)?.request ?? null

  const useTurn = (key: string) =>
    useSyncExternalStore(
      subscribe,
      () => turnAt(key),
      () => null,
    )

  const isWithdrawn = (id: string) => withdrawn.has(id)

  const justAnswered = (key: string) => Date.now() - (answeredAt.get(key) ?? 0) < JUST_ANSWERED_MS

  const takeReturned = (key: string, box: (returned: Returned) => void) => {
    boxes.set(key, box)
    const waiting = returned.get(key)
    returned.delete(key)
    if (waiting) box(waiting)
    return () => {
      if (boxes.get(key) === box) boxes.delete(key)
    }
  }

  return {
    send,
    retry,
    adopt,
    settle,
    stop,
    clear,
    refunded,
    turnAt,
    requestAt,
    useTurn,
    isWithdrawn,
    justAnswered,
    takeReturned,
  }
}

export type AskControls = Pick<ReturnType<typeof createAskTurns>, "stop" | "justAnswered" | "takeReturned">
