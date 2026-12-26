"use client"

import { Toast } from "@base-ui/react/toast"
import { useQuery } from "@tanstack/react-query"
import { Check, Copy } from "lucide-react"
import Image from "next/image"
import Link from "next/link"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useEpisodeBySlug } from "@/components/EpisodesProvider"
import ListenPill from "@/components/ListenPill"
import ListenedLine from "@/components/ListenedLine"
import NoteWindow, { useNoteWindow } from "@/components/NoteWindow"
import PageState from "@/components/PageState"
import PausedState, { useResumedReach } from "@/components/PausedState"
import Toaster from "@/components/Toaster"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useMayBeSignedIn } from "@/hooks/use-me"
import { useWarm } from "@/hooks/use-warm"
import { LISTENING_KEY } from "@/lib/account-keys"
import { blurPlaceholder } from "@/lib/channels"
import { fetchEpisodeRows } from "@/lib/episode-assets"
import { completionFor } from "@/lib/episode-completions"
import { useCompletions } from "@/lib/episode-completions-sync"
import { type KnowledgeNote, noteAnchor } from "@/lib/knowledge-note"
import { useListeningTotals } from "@/lib/listening-sync"
import { orderEpisodeNotes } from "@/lib/notes-by-episode"
import { noteSpan, notesMarkdown } from "@/lib/notes-markdown"
import { pullNotes, useDeleteNote, useNotes } from "@/lib/notes-sync"
import type { Reach } from "@/lib/pull"
import { getQueryClient } from "@/lib/query-client"
import type { SentenceRow } from "@/lib/sentence-audio"
import { cn } from "@/lib/utils"

import { locateNote } from "../../../../../../../shared/note-lines.ts"
import NoteCard from "../NoteCard"
import NotesMasonry from "../NotesMasonry"
import SharePanel from "../SharePanel"

const COPIED_MS = 2000

const byNewest = (a: KnowledgeNote, b: KnowledgeNote) =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0

const SKELETON_CARDS = [0, 1]

const EpisodeNotesSkeleton = ({ name, listed }: { name: string; listed: boolean }) => (
  <div aria-hidden="true">
    <div
      className={cn(
        "mb-4 grid items-center gap-x-6 gap-y-4 rounded-card bg-scrim/30 p-4",
        listed ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1",
      )}
    >
      <div className="flex min-w-0 flex-col gap-2 md:self-end">
        <p className="text-heading font-normal">
          <span className="rounded-mark bg-fg/10 box-decoration-clone text-transparent motion-safe:animate-pulse">
            {name}
          </span>
        </p>
        <Skeleton className="h-5 w-40"></Skeleton>
        <Skeleton className="h-6 w-24"></Skeleton>
      </div>
      {listed && (
        <Skeleton className="col-start-2 row-start-1 size-18 rounded-cover md:row-span-2 md:size-30"></Skeleton>
      )}
      <Skeleton
        className={cn("col-span-full h-8 rounded-full md:col-span-1 md:self-start", listed ? "w-56" : "w-28")}
      ></Skeleton>
    </div>
    <div className="grid items-start gap-4 md:grid-cols-2">
      {SKELETON_CARDS.map(card => (
        <div key={card} className="flex flex-col gap-4 rounded-card bg-scrim/30 p-4">
          <Skeleton className="h-6 w-3/4"></Skeleton>
          <div className="flex flex-col gap-3">
            <Skeleton className="size-5"></Skeleton>
            <div className="flex flex-col gap-2">
              <Skeleton className="h-6 w-full"></Skeleton>
              <Skeleton className="h-6 w-full"></Skeleton>
              <Skeleton className="h-6 w-1/2"></Skeleton>
            </div>
          </div>
          <div className="mt-auto flex h-9 items-center">
            <Skeleton className="h-5 w-24"></Skeleton>
          </div>
        </div>
      ))}
    </div>
  </div>
)

const EpisodeNotes = ({ slug }: { slug: string }) => (
  <Toast.Provider>
    <EpisodeNotesBody slug={slug}></EpisodeNotesBody>
    <Toaster></Toaster>
  </Toast.Provider>
)

const EpisodeNotesBody = ({ slug }: { slug: string }) => {
  const go = useMayBeSignedIn()
  const notesView = useNotes(go)
  const allNotes = notesView.rows
  const listening = useListeningTotals(go)
  const completions = useCompletions(go)
  const episode = useEpisodeBySlug().get(slug)
  const toast = Toast.useToastManager()
  const deleteNote = useDeleteNote()
  const warm = useWarm()
  const [pulled, setPull] = useState<Reach | null>(null)
  const pull = useResumedReach(pulled, notesView.reach)
  const [sharing, setSharing] = useState<{ note: KnowledgeNote; nested: boolean } | null>(null)
  const noteWindow = useNoteWindow()
  const showWindow = noteWindow.show
  const [shareOpen, setShareOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef(0)

  useEffect(
    () => () => {
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = 0
    },
    [],
  )

  useEffect(() => {
    if (!go) return
    let live = true
    void pullNotes().then(reach => {
      if (live) setPull(reach)
    })
    return () => {
      live = false
    }
  }, [go])

  const captions = useQuery({
    queryKey: ["episode-captions", slug],
    queryFn: () => fetchEpisodeRows(slug),
    staleTime: Infinity,
  })
  const rows: SentenceRow[] | null | undefined =
    captions.data ?? (captions.isPending || captions.isFetching ? undefined : null)

  const retry = () => {
    setPull(null)
    void pullNotes().then(setPull)
    void getQueryClient().invalidateQueries({ queryKey: LISTENING_KEY })
    if (captions.isError) void captions.refetch()
  }

  const notes = useMemo(() => allNotes.filter(note => note.slug === slug), [allNotes, slug])
  const ranges = useMemo(
    () => new Map(notes.map(note => [note.id, rows ? locateNote(rows, noteAnchor(note)) : null])),
    [notes, rows],
  )
  const ordered = useMemo(() => orderEpisodeNotes(notes, note => ranges.get(note.id) ?? null), [notes, ranges])
  const newestFirst = useMemo(() => notes.toSorted(byNewest), [notes])

  const markdown = useMemo(
    () =>
      notesMarkdown(ordered, () => ({
        name: episode?.name ?? slug,
        publisher: episode?.publisher ?? "",
        rows: rows ?? null,
      })),
    [ordered, episode, slug, rows],
  )

  const copyMarkdown = () => {
    navigator.clipboard.writeText(markdown).then(
      () => {
        window.clearTimeout(copiedTimer.current)
        setCopied(true)
        copiedTimer.current = window.setTimeout(() => {
          copiedTimer.current = 0
          setCopied(false)
        }, COPIED_MS)
      },
      () => toast.add({ description: "Couldn’t copy your notes." }),
    )
  }

  const view = useCallback(
    (note: KnowledgeNote) => showWindow(note, noteSpan(rows ?? null, ranges.get(note.id) ?? null)),
    [showWindow, rows, ranges],
  )

  const remove = useCallback(
    (note: KnowledgeNote) => {
      deleteNote.mutateAsync(note.id).catch(() => toast.add({ description: "Couldn’t delete this note." }))
    },
    [deleteNote, toast],
  )

  const share = useCallback((note: KnowledgeNote, nested = false) => {
    setSharing({ note, nested })
    setShareOpen(true)
  }, [])

  const sharePanel = (note: KnowledgeNote, nested: boolean) => (
    <SharePanel
      open={shareOpen}
      nested={nested}
      note={note}
      episode={episode}
      rows={rows}
      range={ranges.get(note.id) ?? null}
      onOpenChange={setShareOpen}
      onClosed={() => setSharing(null)}
    ></SharePanel>
  )

  const notesKnown = notes.length > 0 || pull !== null
  const ready = notesKnown && rows !== undefined && listening.settled && completions.settled
  const name = episode?.name ?? slug
  const finished = completionFor(completions.rows, slug) !== undefined
  const seconds = listening.rows.find(total => total.slug === slug)?.seconds

  const paused = notes.length === 0 && pull === "paused"
  const failed = notes.length === 0 && pull === "unreachable"
  const empty = notes.length === 0 && pull !== null && !failed && !paused
  const loading = !failed && !paused && !empty && !ready

  const body = paused ? (
    <PausedState what="your notes can’t be shown" slug={slug}></PausedState>
  ) : failed ? (
    <PageState
      voice={warm.voice}
      line="Couldn’t reach the server, so this page can’t show your notes."
      sub="Nothing is lost."
    >
      <Button onClick={retry}>Try again</Button>
    </PageState>
  ) : empty ? (
    <PageState voice={warm.voice} line="No notes left from this episode.">
      <Button render={<Link href="/notes" />}>Back to All Notes</Button>
    </PageState>
  ) : loading ? (
    <EpisodeNotesSkeleton name={name} listed={episode !== undefined}></EpisodeNotesSkeleton>
  ) : (
    <>
      <div
        className={cn(
          "mb-4 grid items-center gap-x-6 gap-y-4 rounded-card bg-scrim/30 p-4",
          episode ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1",
        )}
      >
        <div className="flex min-w-0 flex-col gap-2 md:self-end">
          <p className="text-heading font-normal text-fg">{name}</p>
          <ListenedLine seconds={seconds} finished={finished} reached={listening.reach === "ok"}></ListenedLine>
          <p className="text-body text-fg-soft">
            <span className="font-num">{notes.length}</span> {notes.length === 1 ? "note" : "notes"}
          </p>
        </div>
        {episode && (
          <Image
            src={episode.imageURL}
            placeholder={blurPlaceholder(episode.imageBlur)}
            alt=""
            width={120}
            height={120}
            quality={90}
            preload
            className="col-start-2 row-start-1 size-18 rounded-cover md:row-span-2 md:size-30"
          />
        )}
        <div className="col-span-full flex flex-wrap items-center gap-2 md:col-span-1 md:self-start">
          {episode && <ListenPill slug={slug} durationSeconds={episode.durationSeconds}></ListenPill>}
          <Button variant="secondary" size="sm" onClick={copyMarkdown}>
            {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
            Copy notes
          </Button>
        </div>
      </div>
      <NotesMasonry
        items={newestFirst}
        keyOf={note => note.id}
        renderItem={note => (
          <NoteCard
            note={note}
            rows={rows ?? null}
            range={ranges.get(note.id) ?? null}
            onView={view}
            onShare={share}
            onDelete={remove}
          ></NoteCard>
        )}
      ></NotesMasonry>
    </>
  )

  return (
    <>
      <div
        data-mentor-list="episode-notes"
        data-mentor-episode={slug}
        data-mentor-state={loading ? "loading" : undefined}
      >
        {body}
      </div>
      {noteWindow.target && (
        <NoteWindow
          key={noteWindow.target.key}
          open={noteWindow.open}
          note={noteWindow.target.note}
          span={noteWindow.target.span}
          mode="view"
          onOpenChange={noteWindow.setOpen}
          onClosed={noteWindow.closed}
          onShare={note => share(note, true)}
        >
          {sharing?.nested && sharePanel(sharing.note, true)}
        </NoteWindow>
      )}
      {sharing && !sharing.nested && sharePanel(sharing.note, false)}
    </>
  )
}

export default EpisodeNotes
