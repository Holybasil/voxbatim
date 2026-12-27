"use client"

import { Toast } from "@base-ui/react/toast"

import type { FormEvent, KeyboardEvent } from "react"

import { type AskTurn, showsStop } from "@/lib/ask-phase"
import { MAX_QUESTION_LENGTH } from "@/lib/sentence-analysis"

import { useSendTap } from "./use-send-tap"

export const useAskBox = ({
  turn,
  onStop,
  justAnswered,
  submit,
}: {
  turn: AskTurn | null
  onStop: () => Promise<unknown>
  justAnswered: () => boolean
  submit: (event: FormEvent) => void
}) => {
  const toast = Toast.useToastManager()
  const say = (description: string) => toast.add({ description, priority: "high", timeout: 6000 })
  const stop = () => void onStop().catch(() => say("Failed to stop due to a server error."))
  const sendTap = useSendTap(showsStop(turn) ? stop : undefined)

  return {
    stop,
    sendTap,
    refuseLong: (text: string) => {
      if (text.length <= MAX_QUESTION_LENGTH) return false
      say(`Keep the question to ${MAX_QUESTION_LENGTH} characters.`)
      return true
    },
    submitByButton: (event: FormEvent) => {
      if (justAnswered()) event.preventDefault()
      else submit(event)
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submit(event)
    },
  }
}
