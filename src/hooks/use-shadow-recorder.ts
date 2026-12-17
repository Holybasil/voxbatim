"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"

import { daysUntilQuotaResets, quotaMessage } from "@/lib/azure-quota"
import { type NotSetUp, notSetUpText, readNotSetUp } from "@/lib/not-set-up"
import { invalidateRecords } from "@/lib/records-sync"
import { toShadowWav } from "@/lib/shadow-audio"
import type { ShadowKept } from "@/lib/shadow-kept"
import { type ShadowScored } from "@/lib/shadow-payload"

import { isRecord } from "../../shared/guards.ts"
import {
  type Captured,
  MIN_RECORDING_MS,
  SHADOW_FAILED,
  SHADOW_NOT_HEARD,
  SHADOW_SILENT,
  useShadowCapture,
} from "./use-shadow-capture"

export type ShadowState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "recording"; startedAt: number }
  | { phase: "scoring" }
  | { phase: "error"; message: string }

export const SHADOW_CUT_OFF = "Cut off before the end. Try again."

interface Pending {
  generation: number
  slug: string
  sentence: string
  original: Promise<Original>
}

type Original = "sent" | "skipped" | "failed" | NotSetUp

export const shadowForm = (slug: string, sentence: string, audio: Blob, name: string) => {
  const form = new FormData()
  form.append("slug", slug)
  form.append("sentence", sentence)
  form.append("audio", audio, name)
  return form
}

const sendOriginal = async (slug: string, line: number, sentence: string, signal: AbortSignal): Promise<Original> => {
  try {
    const params = new URLSearchParams({ slug, line: String(line) })
    const clip = await fetch(`/api/shadow/original?${params}`, { signal })
    const notSetUp = await readNotSetUp(clip)
    if (notSetUp) return notSetUp
    if (clip.status !== 200) return "skipped"
    const wav = await toShadowWav(await clip.arrayBuffer())
    const sent = await fetch("/api/shadow/original", {
      method: "POST",
      body: shadowForm(slug, sentence, wav, "original.wav"),
      signal,
    })
    return sent.ok ? "sent" : "failed"
  } catch {
    return "failed"
  }
}

const logTiming = (entry: Record<string, unknown>) => {
  if (process.env.NODE_ENV !== "development") return
  console.info("shadow timing", entry)
  fetch("/api/shadow/timing", { method: "POST", body: JSON.stringify(entry) }).catch(() => {})
}

export const quotaFailure = async (response: Response) => {
  const body: unknown = await response.json().catch(() => null)
  const days =
    isRecord(body) && typeof body.backInDays === "number" ? body.backInDays : daysUntilQuotaResets(Date.now())
  return quotaMessage(days)
}

export const useShadowRecorder = ({
  slug,
  line,
  sentence,
  kept,
  outlives = false,
  onError,
}: {
  slug: string
  line: number
  sentence: string
  kept: ShadowKept
  outlives?: boolean
  onError?: (message: string) => void
}) => {
  const [state, setState] = useState<ShadowState>({ phase: "idle" })
  const pending = useRef<Pending | null>(null)
  const scoring = useRef<AbortController | null>(null)
  const detached = useRef(new Set<AbortController>())
  const [failedTake, setFailedTake] = useState<string | null>(null)
  const failedRef = useRef<string | null>(null)
  const result = useSyncExternalStore(
    kept.subscribe,
    () => kept.get(slug, sentence),
    () => null,
  )

  const fail = useCallback(
    (message: string) => {
      setState({ phase: "error", message })
      onError?.(message)
    },
    [onError],
  )

  const holdFailed = useCallback((url: string | null) => {
    if (failedRef.current) URL.revokeObjectURL(failedRef.current)
    failedRef.current = url
    setFailedTake(url)
  }, [])

  const ended = useCallback(
    async (captured: Captured) => {
      const current = pending.current
      if (!current || current.generation !== captured.generation) return
      pending.current = null
      const { stop, stoppedAt, tookMs } = captured
      const abort = new AbortController()
      scoring.current = abort
      setState({ phase: "scoring" })
      const live = captured.live
      let failedWav: Blob | null = null
      logTiming({ slug, line, stop: stop ?? "button", tookMs, spoke: captured.spoke, ...captured.levels })
      try {
        const blob = await captured.blob
        if (stop === "silent") {
          if (live()) fail(SHADOW_NOT_HEARD)
          return
        }
        if (tookMs < MIN_RECORDING_MS || !captured.spoke) {
          if (live()) fail(SHADOW_SILENT)
          return
        }
        const wav = await toShadowWav(await blob.arrayBuffer(), { trim: true })
        failedWav = wav
        const original = await current.original
        if (abort.signal.aborted) return
        if (typeof original !== "string") {
          if (live()) fail(notSetUpText(original))
          return
        }
        const response = await fetch("/api/shadow/score", {
          method: "POST",
          body: shadowForm(current.slug, current.sentence, wav, "learner.wav"),
          signal: abort.signal,
        })
        if (response.ok) {
          const scored = (await response.json()) as ShadowScored
          if ("cutOff" in scored) {
            if (live()) fail(SHADOW_CUT_OFF)
            return
          }
          failedWav = null
          invalidateRecords()
          kept
            .keep(current.slug, current.sentence, {
              id: scored.id,
              url: URL.createObjectURL(wav),
              lit: scored.lit,
              hints: scored.hints,
              words: {},
            })
            .forEach(url => URL.revokeObjectURL(url))
          if (!live()) return
          holdFailed(null)
          setState({ phase: "idle" })
          logTiming({ slug, line, original, stopToLitMs: Math.round(performance.now() - stoppedAt) })
        } else if (!live()) return
        else if (response.status === 429) {
          const message = await quotaFailure(response)
          if (live()) fail(message)
        } else {
          const notSetUp = await readNotSetUp(response)
          if (live()) fail(notSetUp ? notSetUpText(notSetUp) : SHADOW_FAILED)
        }
      } catch {
        if (live()) fail(SHADOW_FAILED)
      } finally {
        if (scoring.current === abort) scoring.current = null
        detached.current.delete(abort)
        if (failedWav && live() && kept.holdsFailed(current.slug, current.sentence))
          holdFailed(URL.createObjectURL(failedWav))
      }
    },
    [fail, holdFailed, kept, slug, line],
  )

  const capture = useShadowCapture(undefined, {
    onRecording: startedAt => setState({ phase: "recording", startedAt }),
    onEnded: captured => void ended(captured),
    onDiscarded: () => {
      pending.current = null
      if (scoring.current) detached.current.add(scoring.current)
      scoring.current = null
      holdFailed(null)
      setState({ phase: "idle" })
    },
  })
  const { discard: discardCapture, open, active, finish, analyser } = capture

  const discard = useCallback(
    ({ keepScoring = false }: { keepScoring?: boolean } = {}) => {
      if (!keepScoring) {
        scoring.current?.abort()
        scoring.current = null
      }
      discardCapture()
    },
    [discardCapture],
  )

  const start = useCallback(async () => {
    discard()
    setState({ phase: "starting" })
    const opened = await open()
    if (!opened) return
    if (opened.kind === "failed") {
      fail(opened.message)
      return
    }
    const original = sendOriginal(slug, line, sentence, opened.signal)
    pending.current = { generation: opened.generation, slug, sentence, original }
    const outcome = await original
    if (typeof outcome === "string" || pending.current?.generation !== opened.generation) return
    discard()
    fail(notSetUpText(outcome))
  }, [discard, open, fail, slug, line, sentence])

  const discardRecording = useCallback(() => {
    if (active()) discard({ keepScoring: true })
  }, [active, discard])

  useEffect(() => {
    const inFlight = detached.current
    return () => {
      discard({ keepScoring: outlives })
      if (outlives) return
      inFlight.forEach(abort => abort.abort())
      inFlight.clear()
    }
  }, [discard, outlives])

  const mine = failedTake ?? result?.url ?? null
  return { state, analyser, result, mine, start, finish, discard, discardRecording }
}
