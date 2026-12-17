"use client"

import clsx from "clsx"
import { ArrowUp } from "lucide-react"

import { useEffect, useEffectEvent, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { Button } from "@/components/ui/button"
import { useKeyboardInset } from "@/hooks/use-keyboard-inset"
import { pressBoxToFocus } from "@/hooks/use-send-tap"
import { MAX_NOTE_BODY } from "@/lib/note-payload"
import { swallowPress } from "@/lib/swallow-press"
import { usePodcastStore } from "@/providers/podcast-store-provider"
import { keepDraft, useNoteDrafts } from "@/stores/note-drafts"
import { type Noting } from "@/stores/podcast"

import { NOTE_INPUT, type NoteFlow } from "../episode-notes"

interface NoteBarProps {
  flow: NoteFlow
}

const NoteBar = ({ flow }: NoteBarProps) => {
  const noting = usePodcastStore<Noting | null>(state => state.noting)
  const writing = noting?.stage === "write" ? noting : null
  const draft = useNoteDrafts(state => (writing ? state.drafts[writing.draftId] : undefined))
  const keyboard = useKeyboardInset(writing !== null)
  const [error, setError] = useState<string | null>(null)
  const pressingSave = useRef(false)
  const bar = useRef<HTMLDivElement | null>(null)
  const input = useRef<HTMLTextAreaElement | null>(null)
  const active = noting !== null

  useEffect(() => {
    if (!active) return
    const root = document.documentElement
    root.dataset.noting = ""
    return () => {
      delete root.dataset.noting
    }
  }, [active])

  const leaveWriting = useEffectEvent(() => flow.leaveWriting())

  const keyboardWasUp = useRef(false)
  useEffect(() => {
    const up = keyboard.covered > 0
    if (keyboardWasUp.current && !up && document.activeElement === input.current) input.current?.blur()
    keyboardWasUp.current = up
  }, [keyboard.covered])

  useEffect(() => {
    if (!writing) return
    const leave = (event: PointerEvent) => {
      if (bar.current?.contains(event.target as Node)) return
      swallowPress(event)
      if (document.activeElement === input.current) input.current?.blur()
      else leaveWriting()
    }
    document.addEventListener("pointerdown", leave, true)
    return () => document.removeEventListener("pointerdown", leave, true)
  }, [writing])

  if (!writing || !draft) return null

  const save = () => {
    if (draft.body.length > MAX_NOTE_BODY) return setError("Too long")
    pressingSave.current = true
    input.current?.blur()
    flow.send(draft, writing.range)
  }

  return createPortal(
    <>
      {keyboard.covered > 0 && (
        <div
          aria-hidden="true"
          className="fixed inset-x-0 bottom-0 z-sheet bg-panel mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer md:mentor-open:right-108 wide:mentor-open:right-(--mentor-w)"
          style={{ height: keyboard.covered }}
        ></div>
      )}
      <div
        ref={bar}
        data-note-bar=""
        className={clsx(
          "fixed inset-x-0 z-sheet border-t border-fg/10 bg-panel px-4 pt-3 mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer md:px-6 md:mentor-open:right-108 wide:mentor-open:right-(--mentor-w)",
          keyboard.covered > 0 ? "pb-3" : "pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        )}
        style={{ bottom: keyboard.covered }}
      >
        <div
          onMouseDown={event => pressBoxToFocus(event, input.current)}
          className="glass mx-auto flex min-h-12 max-w-page items-end gap-2 rounded-panel py-1 pr-2"
        >
          <textarea
            ref={input}
            {...{ [NOTE_INPUT]: "" }}
            rows={1}
            value={draft.body}
            placeholder="Write a note"
            aria-label="Note"
            onChange={event => {
              setError(null)
              keepDraft({ ...draft, body: event.target.value })
            }}
            onFocus={() => {
              pressingSave.current = false
            }}
            onBlur={() => {
              setError(null)
              if (pressingSave.current) return
              flow.leaveWriting()
            }}
            className="max-h-23 min-w-0 flex-1 resize-none bg-transparent py-2.5 pl-4 text-body text-fg outline-hidden [field-sizing:content] placeholder:text-fg-faint"
          ></textarea>
          <Button
            variant="icon-solid"
            size="sm"
            aria-label="Save note"
            className="mb-1 shrink-0"
            onPointerDown={() => {
              pressingSave.current = true
            }}
            onPointerCancel={() => {
              pressingSave.current = false
            }}
            onClick={() => {
              pressingSave.current = false
              save()
            }}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
        </div>
        {error && (
          <p role="alert" className="mx-auto mt-2 max-w-page text-meta text-fg-muted">
            {error}
          </p>
        )}
      </div>
    </>,
    document.body,
  )
}

export default NoteBar
