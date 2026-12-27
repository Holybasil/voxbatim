"use client"

import { type FormEvent, useEffect, useRef, useState } from "react"

import AskButton from "@/components/AskButton"
import { useAskBox } from "@/hooks/use-ask-box"
import { dismissKeyboardAfterSend, pressBoxToFocus } from "@/hooks/use-send-tap"
import { useTapFocusInPlace } from "@/hooks/use-tap-focus-in-place"
import { type AskTurn, isAnswering, withReturned } from "@/lib/ask-phase"
import type { AskControls } from "@/lib/ask-turns"
import { MAX_QUESTION_LENGTH } from "@/lib/sentence-analysis"

const AskBox = ({
  placeholder = "Ask the mentor",
  turn,
  asks,
  askKey,
  onSend,
  onStartTyping,
  besidePage = false,
}: {
  placeholder?: string
  turn: AskTurn | null
  asks: AskControls
  askKey: string
  onSend?: (text: string) => Promise<boolean> | boolean
  onStartTyping?: () => void
  besidePage?: boolean
}) => {
  const [text, setText] = useState("")
  const tapFocus = useTapFocusInPlace(besidePage)
  const field = useRef<HTMLTextAreaElement | null>(null)
  const ready = text.trim() !== "" && onSend !== undefined && !isAnswering(turn)

  useEffect(() => asks.takeReturned(askKey, back => setText(current => withReturned(current, back))), [asks, askKey])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    const sent = text.trim()
    if (box.refuseLong(sent)) return
    setText("")
    const accepted = onSend(sent)
    if (accepted === false) {
      setText(sent)
      return
    }
    dismissKeyboardAfterSend(field.current)
    if (accepted !== true) void accepted.then(ok => ok || setText(sent))
  }

  const box = useAskBox({
    turn,
    onStop: () => asks.stop(askKey),
    justAnswered: () => asks.justAnswered(askKey),
    submit,
  })

  return (
    <form
      noValidate
      {...box.sendTap.form}
      onSubmit={box.submitByButton}
      className="shrink-0 border-t border-fg/5 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div
        onMouseDown={event => pressBoxToFocus(event, field.current, besidePage)}
        className="glass flex min-h-12 items-end gap-2 rounded-panel py-1 pr-2"
      >
        <textarea
          {...tapFocus}
          ref={field}
          value={text}
          onChange={event => {
            if (text === "" && event.target.value !== "") onStartTyping?.()
            setText(event.target.value)
          }}
          onKeyDown={box.onKeyDown}
          maxLength={MAX_QUESTION_LENGTH}
          rows={1}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="send"
          className="max-h-23 min-w-0 flex-1 resize-none bg-transparent py-2.5 pl-4 text-body text-fg outline-hidden [field-sizing:content] placeholder:text-fg-faint"
        ></textarea>
        <AskButton turn={turn} onStop={box.stop} dimmed={!ready} label="Send" {...box.sendTap.button}></AskButton>
      </div>
    </form>
  )
}

export default AskBox
