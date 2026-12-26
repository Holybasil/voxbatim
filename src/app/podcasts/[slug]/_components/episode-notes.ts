"use client"

import { Toast } from "@base-ui/react/toast"

import { useContext, useMemo } from "react"
import { flushSync } from "react-dom"

import { useMe } from "@/hooks/use-me"
import { pausedNoteSave, pausedUntilOfError } from "@/lib/db-paused"
import { occurrenceAt } from "@/lib/episode-intent"
import { type KnowledgeNote, noteAnchor } from "@/lib/knowledge-note"
import { type PlacedNote, lineOwners, notesIn, tapLine } from "@/lib/note-lines"
import { useNotes, useSaveNote } from "@/lib/notes-sync"
import { type Reach, reachOf } from "@/lib/pull"
import { type TranscriptSegment } from "@/lib/sentence-audio"
import { signInHref } from "@/lib/sign-in-href"
import { PodcastStoreContext } from "@/providers/podcast-store-provider"
import {
  type NoteDraft,
  draftFor,
  dropDraft,
  hasChanges,
  keepDraft,
  openDraft,
  previewDraft,
  useNoteDrafts,
} from "@/stores/note-drafts"
import { type Noting } from "@/stores/podcast"

import { type LineRange, locateNote } from "../../../../../shared/note-lines.ts"

export interface EpisodeNote extends PlacedNote {
  note: KnowledgeNote
}

export interface EpisodeNotes {
  reach: Reach | null
  signedOut: boolean
  placed: EpisodeNote[]
  owners: (string | null)[]
}

export const NOTE_INPUT = "data-note-input"

export const useEpisodeNotes = (slug: string, segments: TranscriptSegment[]): EpisodeNotes => {
  const me = useMe()
  const notes = useNotes(me.status === "signed-in")
  const placed = useMemo(
    () =>
      notes.rows
        .filter(note => note.slug === slug)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
        .flatMap(note => {
          const range = locateNote(segments, noteAnchor(note))
          return range ? [{ id: note.id, range, note }] : []
        }),
    [notes.rows, slug, segments],
  )
  const owners = useMemo(() => lineOwners(segments.length, placed), [segments.length, placed])
  const signedOut = me.status === "signed-out" || notes.reach === "signed-out"
  return { reach: notes.reach, signedOut, placed, owners }
}

const coveredBy = (range: LineRange, notes: EpisodeNotes) =>
  notesIn(range, notes.placed).map(({ id, range, note }) => ({ id, range, body: note.body }))

const savesLinesOnly = (
  slug: string,
  range: LineRange,
  notes: EpisodeNotes,
  draftId: string | null,
  drafts: Record<string, NoteDraft>,
) => {
  const covered = coveredBy(range, notes)
  if (covered.some(note => note.body.trim() !== "")) return false
  return previewDraft(slug, range, covered, draftId, drafts).body.trim() === ""
}

export const useSaveLinesButton = (slug: string, notes: EpisodeNotes, noting: Noting | null) =>
  useNoteDrafts(({ drafts }) => {
    if (noting?.stage !== "select") return "hidden"
    if (!noting.range) return "disabled"
    return savesLinesOnly(slug, noting.range, notes, noting.draftId, drafts) ? "ready" : "hidden"
  })

export const useNoteFlow = (slug: string, segments: TranscriptSegment[], notes: EpisodeNotes) => {
  const store = useContext(PodcastStoreContext)!
  const toast = Toast.useToastManager()
  const saveNote = useSaveNote()

  const askToSignIn = () =>
    toast.add({
      description: "Sign in to save notes. Listening, captions and translations don't need it.",
      timeout: 8000,
      actionProps: {
        children: "Sign in",
        onClick: () => window.location.assign(signInHref(`/podcasts/${slug}`)),
      },
    })

  const beginSelecting = (line?: number) => {
    if (notes.signedOut) return askToSignIn()
    if (notes.reach !== "ok") return
    store.getState().startSelecting(line === undefined ? null : tapLine(null, line, notes.placed))
  }

  const tap = (line: number) => {
    const { noting, changeSelection } = store.getState()
    if (noting?.stage !== "select") return
    const range = tapLine(noting.range, line, notes.placed)
    if (range) changeSelection(range)
    else stop()
  }

  const canWrite = () => {
    if (notes.signedOut) {
      askToSignIn()
      return false
    }
    return notes.reach === "ok"
  }

  const beginWriting = () => {
    if (!canWrite()) return
    const { noting } = store.getState()
    const target = noting?.range
    if (!target) return
    const draft = openDraft(slug, target, coveredBy(target, notes), noting?.draftId ?? null)
    flushSync(() => store.getState().startWriting(target, draft.id))
    document.querySelector<HTMLTextAreaElement>(`[${NOTE_INPUT}]`)?.focus({ preventScroll: true })
  }

  const send = (draft: NoteDraft, range: LineRange) => {
    const { id } = draft
    const sent = draft.body
    const absorb = notesIn(range, notes.placed)
      .filter(entry => entry.id !== id)
      .map(entry => entry.id)
    const { base, includes } = draft
    keepDraft({ ...draft, base: sent, includes: [id] })
    flushSync(() => store.getState().stopNoting())
    saveNote
      .mutateAsync({
        id,
        slug,
        firstOccurrence: occurrenceAt(segments, range.start),
        lines: segments.slice(range.start, range.end + 1).map(row => ({ text: row.text, zh: row.zh ?? null })),
        body: sent,
        absorb,
      })
      .then(
        () => {
          const now = draftFor(id)
          if (now && !hasChanges(now)) dropDraft(id)
        },
        failure => {
          const now = draftFor(id)
          if (now) keepDraft({ ...now, base, includes })
          const reach = reachOf(failure)
          if (reach === "signed-out") askToSignIn()
          else
            toast.add({
              description: reach === "paused" ? pausedNoteSave(pausedUntilOfError(failure)) : "Couldn’t save",
            })
        },
      )
  }

  const saveLines = () => {
    if (notes.signedOut) return askToSignIn()
    const { noting } = store.getState()
    if (noting?.stage !== "select" || !noting.range || notes.reach !== "ok") return
    if (!savesLinesOnly(slug, noting.range, notes, noting.draftId, useNoteDrafts.getState().drafts)) return
    send(openDraft(slug, noting.range, coveredBy(noting.range, notes), noting.draftId), noting.range)
  }

  const stop = () => {
    const { noting, stopNoting } = store.getState()
    const draft = noting?.draftId ? draftFor(noting.draftId) : undefined
    if (draft && !hasChanges(draft)) dropDraft(draft.id)
    stopNoting()
  }

  const leaveWriting = () => store.getState().backToSelecting()

  return { askToSignIn, beginSelecting, tap, canWrite, beginWriting, send, saveLines, leaveWriting, stop }
}

export type NoteFlow = ReturnType<typeof useNoteFlow>
