"use client"

import { Popover } from "@base-ui/react/popover"
import { BigWave, ChevronsLeftRight, Headphones, Share, Trash2 } from "lucide-react"

import { memo } from "react"

import ConfirmPopup from "@/components/ConfirmPopup"
import EpisodeLink from "@/components/EpisodeLink"
import { Button } from "@/components/ui/button"
import { sentenceHref } from "@/lib/episode-intent"
import type { KnowledgeNote } from "@/lib/knowledge-note"
import { noteSpan } from "@/lib/notes-markdown"
import type { SentenceRow } from "@/lib/sentence-audio"

import type { LineRange } from "../../../../../../../shared/note-lines.ts"

interface NoteCardProps {
  note: KnowledgeNote
  rows: SentenceRow[] | null
  range: LineRange | null
  onView: (note: KnowledgeNote) => void
  onShare: (note: KnowledgeNote) => void
  onDelete: (note: KnowledgeNote) => void
}

const NoteCard = memo(function NoteCard({ note, rows, range, onView, onShare, onDelete }: NoteCardProps) {
  const span = noteSpan(rows, range)

  return (
    <div data-note={note.id} data-mentor-item={note.id} className="flex flex-col gap-4 rounded-card bg-scrim/30 p-4">
      <Button
        variant="text"
        size="inline"
        aria-haspopup="dialog"
        className="flex w-full flex-col items-start justify-start gap-4"
        onClick={() => onView(note)}
      >
        {note.body && <span className="block text-body whitespace-pre-wrap text-fg">{note.body}</span>}
        <span className="flex w-full flex-col items-start gap-3">
          <BigWave className="size-5 text-fg/75"></BigWave>
          <span data-note-quote className="line-clamp-6 min-w-0">
            {note.lines.map((line, offset) => (
              <span key={offset} className="mt-2 block text-meta text-fg/75 first:mt-0">
                {line.text}
              </span>
            ))}
          </span>
        </span>
      </Button>

      <div className="mt-auto flex items-center gap-2">
        {span ? (
          <EpisodeLink
            href={sentenceHref(note.slug, note.lines[0].text, note.firstOccurrence)}
            className="mr-auto inline-flex min-w-0 items-center gap-2 font-num text-meta text-fg"
          >
            <Headphones className="size-4 shrink-0" aria-hidden="true"></Headphones>
            <span className="truncate">{span}</span>
          </EpisodeLink>
        ) : (
          <span className="mr-auto"></span>
        )}

        <Button
          variant="icon"
          size="sm"
          aria-haspopup="dialog"
          aria-label="Open this note"
          onClick={() => onView(note)}
        >
          <ChevronsLeftRight className="size-4 -rotate-45"></ChevronsLeftRight>
        </Button>

        <Button
          variant="icon"
          size="sm"
          aria-haspopup="dialog"
          aria-label="Share this note"
          onClick={() => onShare(note)}
        >
          <Share className="size-4"></Share>
        </Button>

        <Popover.Root>
          <Button render={<Popover.Trigger></Popover.Trigger>} variant="icon" size="sm" aria-label="Delete this note">
            <Trash2 className="size-4"></Trash2>
          </Button>
          <ConfirmPopup
            title="Delete this note?"
            description="Saved expressions stay in your collection."
            keepLabel="Keep it"
            confirmLabel="Delete"
            onConfirm={() => onDelete(note)}
          ></ConfirmPopup>
        </Popover.Root>
      </div>
    </div>
  )
})

export default NoteCard
