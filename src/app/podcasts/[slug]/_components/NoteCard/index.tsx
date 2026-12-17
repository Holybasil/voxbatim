"use client"

import { Drawer } from "@base-ui/react/drawer"
import { AudioLines, PencilSparkles } from "lucide-react"

import { useState } from "react"

import NoteWindow, { useNoteWindow } from "@/components/NoteWindow"
import { Button } from "@/components/ui/button"
import { noteSpan } from "@/lib/notes-markdown"
import { type TranscriptSegment } from "@/lib/sentence-audio"
import { usePodcastStore } from "@/providers/podcast-store-provider"
import { dropDraft } from "@/stores/note-drafts"
import { formatClock, transToSeconds } from "@/utils"

import { type EpisodeNote, type EpisodeNotes, type NoteFlow } from "../episode-notes"

interface NoteCardProps {
  segments: TranscriptSegment[]
  notes: EpisodeNotes
  flow: NoteFlow
}

const NoteCard = ({ segments, notes, flow }: NoteCardProps) => {
  const noteCardId = usePodcastStore<string | null>(state => state.noteCardId)
  const closeNoteCard = usePodcastStore<() => void>(state => state.closeNoteCard)
  const open = noteCardId !== null
  const current = notes.placed.find(entry => entry.id === noteCardId)
  const [shown, setShown] = useState<EpisodeNote | undefined>(current)
  if (current && current !== shown) setShown(current)
  const noteWindow = useNoteWindow()

  const edit = () => {
    if (!shown || !flow.canWrite()) return
    closeNoteCard()
    noteWindow.show(shown.note, noteSpan(segments, shown.range))
  }

  const start = shown ? segments[shown.range.start] : undefined
  const end = shown ? segments[shown.range.end] : undefined

  return (
    <>
      <Drawer.Root
        open={open && current !== undefined}
        onOpenChange={(next, { reason, event }) => {
          if (next || reason === "focus-out") return
          if (reason === "outside-press" && event.target instanceof Element && event.target.closest("[data-note-tint]"))
            return
          closeNoteCard()
        }}
        onOpenChangeComplete={next => {
          if (!next) setShown(undefined)
        }}
        modal={false}
        swipeDirection="down"
      >
        <Drawer.Portal>
          <Drawer.Viewport className="pointer-events-none fixed inset-0 z-sheet flex items-end justify-center px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer md:px-0 md:pb-6 md:mentor-open:right-108 wide:mentor-open:right-(--mentor-w)">
            <Drawer.Popup
              initialFocus={false}
              finalFocus={false}
              className="pointer-events-auto relative flex max-h-[85dvh] w-full flex-col rounded-panel border border-fg/10 bg-panel px-6 pt-2 pb-3 text-fg-soft outline-hidden transform-[translateY(var(--drawer-swipe-movement-y))] transition-transform duration-450 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:transform-[translateY(calc(100%+3rem))] data-starting-style:transform-[translateY(calc(100%+3rem))] data-swiping:select-none md:w-[min(72rem,calc(100%-3rem))] md:px-8"
            >
              <Drawer.Content className="flex min-h-0 flex-col gap-1">
                <div className="-mr-3 flex h-11 shrink-0 items-center gap-2 font-num text-meta text-fg-muted">
                  <AudioLines className="size-4" aria-hidden="true" />
                  {start && end && (
                    <span>
                      {formatClock(transToSeconds(start.startTime))}–{formatClock(transToSeconds(end.endTime))}
                    </span>
                  )}
                  <Button variant="icon" aria-label="Edit this note" className="ml-auto shrink-0" onClick={edit}>
                    <PencilSparkles aria-hidden="true" />
                  </Button>
                </div>
                <Drawer.Title className="sr-only">Note</Drawer.Title>
                <Drawer.Description className="min-h-0 overflow-y-auto pb-3 text-body whitespace-pre-wrap text-fg">
                  {shown?.note.body}
                </Drawer.Description>
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
      {noteWindow.target && (
        <NoteWindow
          key={noteWindow.target.key}
          open={noteWindow.open}
          note={noteWindow.target.note}
          span={noteWindow.target.span}
          mode="edit"
          onOpenChange={noteWindow.setOpen}
          onClosed={noteWindow.closed}
          onSaved={() => dropDraft(noteWindow.target!.note.id)}
        ></NoteWindow>
      )}
    </>
  )
}

export default NoteCard
