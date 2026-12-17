"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { notSetUpText, readNotSetUp } from "@/lib/not-set-up"
import { toShadowWav } from "@/lib/shadow-audio"
import type { KeptTake, ShadowKept } from "@/lib/shadow-kept"
import type { WordScored } from "@/lib/shadow-payload"
import { WORD_VAD } from "@/lib/shadow-vad"

import {
  type Captured,
  MIN_RECORDING_MS,
  SHADOW_FAILED,
  SHADOW_NOT_HEARD,
  SHADOW_SILENT,
  useShadowCapture,
} from "./use-shadow-capture"
import { quotaFailure, shadowForm } from "./use-shadow-recorder"

export type WordTakeState =
  | { phase: "idle" }
  | { phase: "starting"; word: number }
  | { phase: "recording"; word: number }
  | { phase: "scoring"; word: number }
  | { phase: "error"; word: number; message: string }

interface WordTarget {
  slug: string
  sentence: string
  id: string
  word: number
}

interface Pending extends WordTarget {
  generation: number
}

export const useWordTake = (kept: ShadowKept) => {
  const [state, setState] = useState<WordTakeState>({ phase: "idle" })
  const pending = useRef<Pending | null>(null)
  const scoring = useRef<AbortController | null>(null)

  const ended = useCallback(
    async (captured: Captured) => {
      const current = pending.current
      if (!current || current.generation !== captured.generation) return
      pending.current = null
      const { word } = current
      const abort = new AbortController()
      scoring.current = abort
      setState({ phase: "scoring", word })
      const live = captured.live
      const fail = (message: string) => {
        if (live()) setState({ phase: "error", word, message })
      }
      try {
        const blob = await captured.blob
        if (captured.stop === "silent") return fail(SHADOW_NOT_HEARD)
        if (captured.tookMs < MIN_RECORDING_MS || !captured.spoke) return fail(SHADOW_SILENT)
        const wav = await toShadowWav(await blob.arrayBuffer(), { trim: true })
        if (abort.signal.aborted) return
        const form = shadowForm(current.slug, current.sentence, wav, "learner.wav")
        form.append("word", String(word))
        const response = await fetch("/api/shadow/word-score", { method: "POST", body: form, signal: abort.signal })
        if (!live()) return
        if (response.status === 429) return fail(await quotaFailure(response))
        if (!response.ok) {
          const notSetUp = await readNotSetUp(response)
          return fail(notSetUp ? notSetUpText(notSetUp) : SHADOW_FAILED)
        }
        const scored = (await response.json()) as WordScored
        if (!live()) return
        if (scored.verdict === "unheard") return fail(SHADOW_SILENT)
        kept
          .keepWord(current.slug, current.sentence, current.id, word, {
            verdict: scored,
            url: URL.createObjectURL(wav),
          })
          .forEach(url => URL.revokeObjectURL(url))
        setState({ phase: "idle" })
      } catch {
        fail(SHADOW_FAILED)
      } finally {
        if (scoring.current === abort) scoring.current = null
      }
    },
    [kept],
  )

  const capture = useShadowCapture(WORD_VAD, {
    onRecording: () => {},
    onReady: () => {
      const current = pending.current
      if (current) setState({ phase: "recording", word: current.word })
    },
    onEnded: captured => void ended(captured),
    onDiscarded: () => {
      pending.current = null
      scoring.current?.abort()
      scoring.current = null
      setState({ phase: "idle" })
    },
  })
  const { discard, open, finish, active } = capture
  const recording = state.phase === "starting" || state.phase === "recording"
  const busy = recording || state.phase === "scoring"
  const discardRecording = useCallback(() => {
    if (active()) discard()
  }, [active, discard])

  const start = useCallback(
    async (target: WordTarget) => {
      discard()
      setState({ phase: "starting", word: target.word })
      const opened = await open()
      if (!opened) return
      if (opened.kind === "failed") {
        setState({ phase: "error", word: target.word, message: opened.message })
        return
      }
      pending.current = { ...target, generation: opened.generation }
    },
    [discard, open],
  )

  useEffect(() => discard, [discard])

  return { state, recording, busy, start, finish, discard, discardRecording }
}

export type WordTaker = ReturnType<typeof useWordTake>

export interface WordPractice {
  wordTake: WordTaker
  slug: string
  sentence: string
  take: KeptTake
  hearing: string | null
  hear: (url: string) => void
  beforeStart: () => void
}
