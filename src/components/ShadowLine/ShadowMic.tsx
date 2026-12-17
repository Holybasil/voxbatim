"use client"

import clsx from "clsx"
import { LoaderCircle, Mic, Square } from "lucide-react"

import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import type { ShadowState } from "@/hooks/use-shadow-recorder"
import { MAX_TAKE_SECONDS } from "@/lib/shadow-payload"

const micLabel = (phase: ShadowState["phase"]) =>
  phase === "recording"
    ? "Stop and score"
    : phase === "starting"
      ? "Cancel recording"
      : phase === "scoring"
        ? "Scoring"
        : "Record yourself saying this"

const TAKE_WARNING_SECONDS = Math.ceil(MAX_TAKE_SECONDS - 5)

const RecordingClock = ({ startedAt }: { startedAt: number }) => {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const tick = window.setInterval(() => setElapsed(performance.now() - startedAt), 1000)
    return () => window.clearInterval(tick)
  }, [startedAt])
  const seconds = Math.floor(elapsed / 1000)
  return (
    <span className={clsx("font-num", seconds >= TAKE_WARNING_SECONDS && "text-danger")}>
      {`0:${String(seconds).padStart(2, "0")}`}
    </span>
  )
}

export const ShadowMic = ({ state, onPress }: { state: ShadowState; onPress: () => void }) =>
  state.phase === "recording" ? (
    <Button variant="text" aria-label={micLabel("recording")} onClick={onPress}>
      <Square className="size-4" aria-hidden="true" />
      <RecordingClock startedAt={state.startedAt}></RecordingClock>
    </Button>
  ) : (
    <Button variant="icon" aria-label={micLabel(state.phase)} className="shrink-0" onClick={onPress}>
      {state.phase === "starting" || state.phase === "scoring" ? (
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <Mic className="size-4" aria-hidden="true" />
      )}
    </Button>
  )
