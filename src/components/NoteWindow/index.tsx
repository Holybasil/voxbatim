"use client"

import { Dialog } from "@base-ui/react/dialog"
import { Toast } from "@base-ui/react/toast"
import clsx from "clsx"
import { ArrowUp, BigWave, LoaderCircle, PencilSparkles, Share, X } from "lucide-react"
import Image from "next/image"

import { type CSSProperties, Fragment, type ReactNode, useCallback, useRef, useState } from "react"
import { flushSync } from "react-dom"

import { useEpisodeBySlug } from "@/components/EpisodesProvider"
import { Button } from "@/components/ui/button"
import { DRAG_SCROLLS, useHoldPageDrag } from "@/hooks/use-hold-page-drag"
import { useKeyboardInset } from "@/hooks/use-keyboard-inset"
import { useMediaQuery } from "@/hooks/use-media-query"
import { useSendTap } from "@/hooks/use-send-tap"
import { useTapFocusInPlace } from "@/hooks/use-tap-focus-in-place"
import { blurPlaceholder } from "@/lib/channels"
import { pausedNoteSave, pausedUntilOfError } from "@/lib/db-paused"
import type { KnowledgeNote } from "@/lib/knowledge-note"
import { MAX_NOTE_BODY } from "@/lib/note-payload"
import { useUpdateNoteBody } from "@/lib/notes-sync"
import { reachOf } from "@/lib/pull"

const NOTE_WINDOW_INPUT = "data-note-window-input"
const WIDE = "(min-width: 48rem)"

const focusNoteWindowInput = () =>
  document.querySelector<HTMLTextAreaElement>(`[${NOTE_WINDOW_INPUT}]`)?.focus({ preventScroll: true })

interface NoteWindowTarget {
  note: KnowledgeNote
  span: string | null
  key: number
}

export const useNoteWindow = () => {
  const [target, setTarget] = useState<NoteWindowTarget | null>(null)
  const [open, setOpen] = useState(false)
  const opened = useRef(0)
  const show = useCallback((note: KnowledgeNote, span: string | null) => {
    opened.current += 1
    const next = { note, span, key: opened.current }
    flushSync(() => {
      setTarget(next)
      setOpen(true)
    })
    focusNoteWindowInput()
  }, [])
  const closed = useCallback(() => setTarget(null), [])
  return { target, open, setOpen, show, closed }
}

interface NoteWindowProps {
  open: boolean
  note: KnowledgeNote
  span: string | null
  mode: "view" | "edit"
  onOpenChange: (open: boolean) => void
  onClosed: () => void
  onSaved?: () => void
  onShare?: (note: KnowledgeNote) => void
  children?: ReactNode
}

const NoteWindow = ({
  open,
  note,
  span,
  mode,
  onOpenChange,
  onClosed,
  onSaved,
  onShare,
  children,
}: NoteWindowProps) => {
  const [body, setBody] = useState(note.body)
  const [editing, setEditing] = useState<string | null>(mode === "edit" ? note.body : null)
  const [saving, setSaving] = useState(false)
  const toast = Toast.useToastManager()
  const listed = useEpisodeBySlug().get(note.slug)
  const cover = listed?.imageURL
  const updateBody = useUpdateNoteBody()
  const live = useKeyboardInset(open && editing !== null)
  const [held, setHeld] = useState(live)
  if (open && (held.covered !== live.covered || held.visible !== live.visible)) setHeld(live)
  const keyboard = open ? live : held
  const tapFocus = useTapFocusInPlace(useMediaQuery(WIDE, true))
  const sendTap = useSendTap()
  const popup = useRef<HTMLDivElement | null>(null)
  const field = useRef<HTMLTextAreaElement | null>(null)
  const backdrop = useRef<HTMLDivElement | null>(null)
  const [layers] = useState(() => [popup, backdrop])
  useHoldPageDrag(open, layers)
  const raised = keyboard.covered > 0

  const edit = () => {
    flushSync(() => setEditing(body))
    field.current?.focus({ preventScroll: true })
  }

  const save = async () => {
    if (editing === null || saving) return
    setSaving(true)
    try {
      await updateBody.mutateAsync({ id: note.id, body: editing })
      setBody(editing)
      onSaved?.()
      if (mode === "edit") {
        field.current?.blur()
        onOpenChange(false)
      } else setEditing(null)
    } catch (failure) {
      const reach = reachOf(failure)
      toast.add({
        description:
          reach === "signed-out"
            ? "Sign in to save notes."
            : reach === "paused"
              ? pausedNoteSave(pausedUntilOfError(failure))
              : "Couldn’t save",
      })
    } finally {
      setSaving(false)
    }
  }

  const style = raised
    ? ({
        "--note-window-bottom": `${keyboard.covered}px`,
        "--note-window-height": `${keyboard.visible}px`,
      } as CSSProperties)
    : undefined

  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      onOpenChangeComplete={next => {
        if (!next) onClosed()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          ref={backdrop}
          className="fixed inset-0 z-modal min-h-dvh bg-scrim/50 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none"
        ></Dialog.Backdrop>
        <Dialog.Popup
          ref={popup}
          initialFocus={mode === "edit" ? false : undefined}
          style={style}
          className={clsx(
            "fixed inset-x-0 bottom-(--note-window-bottom,0px) z-modal flex h-(--note-window-height,100dvh) flex-col overflow-hidden bg-panel pt-[env(safe-area-inset-top)] text-fg-soft outline-hidden transition-[translate,opacity] duration-300 ease-drawer data-ending-style:translate-y-[calc(100%+var(--note-window-bottom,0px))] data-starting-style:translate-y-full motion-reduce:transition-none",
            !raised &&
              "md:bottom-[calc(var(--note-window-bottom,0px)+1.5rem)] md:mx-auto md:h-[min(48rem,calc(var(--note-window-height,100dvh)-3rem))] md:w-[min(72rem,calc(100vw-3rem))] md:rounded-panel md:border md:border-fg/10 md:pt-0 md:data-ending-style:translate-y-8 md:data-ending-style:opacity-0 md:data-starting-style:translate-y-8 md:data-starting-style:opacity-0",
          )}
        >
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-fg/10 pr-2 pl-4 md:pl-6">
            {cover && (
              <Image
                src={cover}
                placeholder={blurPlaceholder(listed?.imageBlur)}
                alt=""
                width={36}
                height={36}
                quality={90}
                loading="eager"
                className="size-8 shrink-0 rounded-cover object-cover md:size-9"
              />
            )}
            <Dialog.Title className="min-w-0 flex-1 truncate font-num text-meta text-fg-soft">
              {span ?? "Note"}
            </Dialog.Title>
            <Button render={<Dialog.Close />} variant="icon" aria-label="Close" className="shrink-0">
              <X aria-hidden="true"></X>
            </Button>
          </header>

          <form
            {...sendTap.form}
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={event => {
              event.preventDefault()
              void save()
            }}
          >
            <div className="flex min-h-0 flex-1 flex-col items-center gap-6 px-6 pt-4 pb-4 md:px-8 md:pt-6 md:pb-6">
              {editing !== null ? (
                <div className={clsx("w-full md:max-w-2xl", raised ? "flex min-h-0 flex-1 flex-col" : "shrink-0")}>
                  <div className={clsx("-m-3", raised && "flex min-h-0 flex-1 flex-col")}>
                    <textarea
                      {...{ [NOTE_WINDOW_INPUT]: "", [DRAG_SCROLLS]: "" }}
                      {...tapFocus}
                      ref={field}
                      value={editing}
                      maxLength={MAX_NOTE_BODY}
                      aria-disabled={saving || undefined}
                      placeholder="Your note"
                      aria-label="Your note"
                      className={clsx(
                        "block w-full resize-none rounded-row bg-fg/5 p-3 text-body text-fg outline-hidden placeholder:text-fg-faint aria-disabled:opacity-40",
                        raised ? "min-h-0 flex-1" : "h-[calc(var(--note-words-lines)+1.5rem)]",
                      )}
                      onChange={event => {
                        if (saving) return
                        setEditing(event.target.value)
                      }}
                    ></textarea>
                  </div>
                </div>
              ) : (
                body && (
                  <div className="w-full shrink-0 md:max-w-2xl">
                    <p
                      {...{ [DRAG_SCROLLS]: "" }}
                      className="max-h-(--note-words-lines) overflow-y-auto overscroll-contain text-body whitespace-pre-wrap text-fg"
                    >
                      {body}
                    </p>
                  </div>
                )
              )}

              <div
                data-note-window-quote=""
                {...{ [DRAG_SCROLLS]: "" }}
                className={clsx(
                  "min-h-0 w-full flex-1 flex-col items-start gap-3 overflow-y-auto overscroll-contain md:max-w-2xl",
                  raised ? "hidden" : "flex",
                )}
              >
                <BigWave className="size-5 shrink-0 text-fg/75" aria-hidden="true"></BigWave>
                <span className="flex min-w-0 flex-col gap-2">
                  {note.lines.map((line, offset) => (
                    <span key={offset} className="block text-body text-fg/75">
                      {line.text}
                    </span>
                  ))}
                </span>
              </div>
            </div>

            <div
              className={clsx(
                "flex shrink-0 items-center justify-end gap-2 border-t border-fg/10 px-4 pt-3 md:px-6",
                raised ? "pb-3" : "pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-4",
              )}
            >
              {editing !== null ? (
                <Fragment key="edit">
                  {raised && (
                    <p className="flex min-w-0 flex-1 items-center gap-3">
                      <BigWave className="size-5 shrink-0 text-fg-faint" aria-hidden="true"></BigWave>
                      <span className="min-w-0 truncate text-body text-fg/75">
                        {note.lines.map(line => line.text).join(" ")}
                      </span>
                    </p>
                  )}
                  <Button
                    {...sendTap.button}
                    type="submit"
                    variant="icon-solid"
                    aria-label="Save note"
                    className="shrink-0"
                  >
                    {saving ? (
                      <LoaderCircle className="animate-spin" aria-hidden="true"></LoaderCircle>
                    ) : (
                      <ArrowUp aria-hidden="true"></ArrowUp>
                    )}
                  </Button>
                </Fragment>
              ) : (
                <Fragment key="view">
                  {onShare && (
                    <Button
                      type="button"
                      variant="icon"
                      aria-haspopup="dialog"
                      aria-label="Share this note"
                      onClick={() => onShare({ ...note, body })}
                    >
                      <Share aria-hidden="true"></Share>
                    </Button>
                  )}
                  <Button type="button" variant="icon" aria-label="Edit this note" onClick={edit}>
                    <PencilSparkles aria-hidden="true"></PencilSparkles>
                  </Button>
                </Fragment>
              )}
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
      {children}
    </Dialog.Root>
  )
}

export default NoteWindow
