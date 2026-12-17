"use client"

import { ArrowUp } from "lucide-react"

import { type FormEvent, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { dismissKeyboardAfterSend, pressBoxToFocus, useSendTap } from "@/hooks/use-send-tap"
import { useTapFocusInPlace } from "@/hooks/use-tap-focus-in-place"

const AskBox = ({
  placeholder = "Ask the mentor",
  onSend,
  onStartTyping,
  besidePage = false,
}: {
  placeholder?: string
  onSend?: (text: string) => Promise<boolean> | boolean
  onStartTyping?: () => void
  besidePage?: boolean
}) => {
  const [text, setText] = useState("")
  const tapFocus = useTapFocusInPlace(besidePage)
  const sendTap = useSendTap()
  const field = useRef<HTMLInputElement | null>(null)
  const ready = text.trim() !== "" && onSend !== undefined

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    const sent = text.trim()
    setText("")
    const accepted = onSend(sent)
    if (accepted === false) {
      setText(sent)
      return
    }
    dismissKeyboardAfterSend(field.current)
    if (accepted !== true) void accepted.then(ok => ok || setText(sent))
  }

  return (
    <form
      {...sendTap.form}
      onSubmit={submit}
      className="shrink-0 border-t border-fg/5 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div
        onMouseDown={event => pressBoxToFocus(event, field.current, besidePage)}
        className="glass flex min-h-12 items-end gap-2 rounded-panel py-1 pr-2"
      >
        <input
          {...tapFocus}
          ref={field}
          value={text}
          onChange={event => {
            if (text === "" && event.target.value !== "") onStartTyping?.()
            setText(event.target.value)
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="send"
          className="min-w-0 flex-1 self-stretch bg-transparent py-2.5 pl-4 text-body text-fg outline-hidden placeholder:text-fg-faint"
        ></input>
        <Button
          type="submit"
          variant="icon-solid"
          size="sm"
          className="mb-1 shrink-0"
          aria-label="Send"
          aria-disabled={!ready}
          {...sendTap.button}
        >
          <ArrowUp aria-hidden="true"></ArrowUp>
        </Button>
      </div>
    </form>
  )
}

export default AskBox
