"use client"

import Image from "next/image"
import Link from "next/link"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"

import { useEpisodeBySlug } from "@/components/EpisodesProvider"
import ListenedLine from "@/components/ListenedLine"
import PageState from "@/components/PageState"
import PausedState, { useResumedReach } from "@/components/PausedState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useMayBeSignedIn } from "@/hooks/use-me"
import { useWarm } from "@/hooks/use-warm"
import { LISTENING_KEY } from "@/lib/account-keys"
import { blurPlaceholder } from "@/lib/channels"
import { completionFor } from "@/lib/episode-completions"
import { useCompletions } from "@/lib/episode-completions-sync"
import { useListeningTotals } from "@/lib/listening-sync"
import { episodeNoteGroups } from "@/lib/notes-by-episode"
import { pullNotes, useNotes } from "@/lib/notes-sync"
import type { Reach } from "@/lib/pull"
import { getQueryClient } from "@/lib/query-client"

const noSubscription = () => () => {}

const useSlot = (id: string) =>
  useSyncExternalStore(
    noSubscription,
    () => document.getElementById(id),
    () => null,
  )

const SKELETON_ROWS = [0, 1]

const NotesSkeleton = () => (
  <ul aria-hidden="true" className="flex flex-col gap-6">
    {SKELETON_ROWS.map(row => (
      <li key={row}>
        <div className="flex items-center gap-4 px-1">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-7 w-24"></Skeleton>
            <Skeleton className="h-5 w-3/4"></Skeleton>
            <Skeleton className="h-4 w-40"></Skeleton>
          </div>
          <Skeleton className="size-18 shrink-0 rounded-cover"></Skeleton>
        </div>
      </li>
    ))}
  </ul>
)

const plural = (count: number, word: string) => (
  <>
    <span className="font-num">{count}</span> {count === 1 ? word : `${word}s`}
  </>
)

const NotesList = ({ actionsId }: { actionsId: string }) => {
  const go = useMayBeSignedIn()
  const notesView = useNotes(go)
  const notes = notesView.rows
  const listening = useListeningTotals(go)
  const completions = useCompletions(go)
  const episodes = useEpisodeBySlug()
  const actionsSlot = useSlot(actionsId)
  const [pulled, setPull] = useState<Reach | null>(null)
  const pull = useResumedReach(pulled, notesView.reach)
  const warm = useWarm()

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

  const retry = () => {
    setPull(null)
    void pullNotes().then(setPull)
    void getQueryClient().invalidateQueries({ queryKey: LISTENING_KEY })
  }

  const groups = useMemo(() => episodeNoteGroups(notes), [notes])
  const seconds = useMemo(() => new Map(listening.rows.map(total => [total.slug, total.seconds])), [listening.rows])

  const notesKnown = notes.length > 0 || pull !== null
  const ready = notesKnown && listening.settled && completions.settled
  const loading = !ready || (notes.length === 0 && (pull === "unreachable" || pull === "paused"))

  const body = !ready ? (
    <NotesSkeleton></NotesSkeleton>
  ) : notes.length === 0 ? (
    pull === "paused" ? (
      <PausedState what="your notes can’t be shown"></PausedState>
    ) : pull === "unreachable" ? (
      <PageState
        voice={warm.voice}
        line="Couldn’t reach the server, so this page can’t show your notes."
        sub="Nothing is lost."
      >
        <Button onClick={retry}>Try again</Button>
      </PageState>
    ) : (
      <PageState voice={warm.voice} line={warm.line("notesEmpty")} sub="Tap a line, then Save as note.">
        <Button render={<Link href="/" />}>Go to listen</Button>
      </PageState>
    )
  ) : (
    <ul className="flex flex-col gap-6">
      {groups.map(({ slug, count }) => {
        const episode = episodes.get(slug)
        return (
          <li key={slug} data-mentor-item={slug}>
            <Link href={`/notes/${slug}`} className="flex items-center gap-4 rounded-row px-1">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="text-heading font-medium text-fg">{plural(count, "note")}</p>
                <h3 className="line-clamp-2 text-body text-fg-soft">{episode?.name ?? slug}</h3>
                <ListenedLine
                  seconds={seconds.get(slug)}
                  finished={completionFor(completions.rows, slug) !== undefined}
                  reached={listening.reach === "ok"}
                ></ListenedLine>
              </div>
              {episode && (
                <Image
                  src={episode.imageURL}
                  placeholder={blurPlaceholder(episode.imageBlur)}
                  alt=""
                  width={72}
                  height={72}
                  quality={90}
                  className="size-18 shrink-0 rounded-cover"
                />
              )}
            </Link>
          </li>
        )
      })}
    </ul>
  )

  return (
    <>
      {actionsSlot &&
        ready &&
        notes.length > 0 &&
        createPortal(
          <p className="text-meta text-fg-muted max-md:hidden">
            {plural(notes.length, "note")} · {plural(groups.length, "episode")}
          </p>,
          actionsSlot,
        )}
      <div data-mentor-list="notes" data-mentor-state={loading ? "loading" : undefined}>
        {body}
      </div>
    </>
  )
}

export default NotesList
