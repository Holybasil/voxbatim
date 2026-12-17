"use client"

import { useQuery } from "@tanstack/react-query"
import clsx from "clsx"
import { X } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"

import { useState } from "react"

import EpisodeLink from "@/components/EpisodeLink"
import { useEpisodes } from "@/components/EpisodesProvider"
import { Button } from "@/components/ui/button"
import { MentorIcon } from "@/components/ui/mentor-icon"
import { dismissedOn } from "@/lib/bubble-dismissals"
import { halfHeard } from "@/lib/channels"
import { crashSwitch } from "@/lib/crash-switch"
import { useCompletions } from "@/lib/episode-completions-sync"
import { useProgress } from "@/lib/episode-progress-sync"
import { localDayKey } from "@/lib/finished-grid"
import {
  type Bubble,
  type BubbleInputs,
  bubbleIds,
  bubbleOf,
  bubblePageOf,
  bubbleSectionOf,
  bubbleText,
} from "@/lib/mentor-overview"
import { type Signed, useBubble, usePractiseLeft } from "@/lib/mentor-panel-sync"
import type { RecordsTarget } from "@/lib/records"
import { PRACTISE_NEXT_HASH, isRecordsPath, recordsPath } from "@/lib/records-route"
import { useRecordsWeek } from "@/lib/records-sync"
import { localDay, statusQuery } from "@/lib/review-sync"
import { useMentorPanel } from "@/stores/mentor-panel"

const LAUNCHER_ATTRIBUTE = "data-mentor-launcher"

export const focusLauncher = () =>
  requestAnimationFrame(() =>
    document.querySelector<HTMLButtonElement>(`[${LAUNCHER_ATTRIBUTE}]`)?.focus({ preventScroll: true }),
  )

const answerOf = <T,>(query: { data?: Signed<T>; isError: boolean }) =>
  query.data?.reach === "ok" ? query.data.data : query.isError || query.data?.reach === "signed-out" ? null : undefined

const useBubbleInputs = (pathname: string, today: string): BubbleInputs => {
  const status = useQuery(statusQuery(localDay(new Date()), true))
  const left = answerOf(usePractiseLeft())
  const answer = answerOf(useBubble(true))
  const episodes = useEpisodes()
  const progress = useProgress()
  const completions = useCompletions()
  const practise = left === undefined ? undefined : (left?.practise ?? null)
  const current = halfHeard(episodes, progress.rows, completions.rows)
  return {
    answer,
    review: status.isError ? null : status.data,
    practise,
    continuing:
      progress.reach === null || completions.reach === null
        ? undefined
        : current
          ? { slug: current.slug, name: current.name }
          : null,
    page: bubblePageOf(pathname, practise?.start ?? null),
    today,
  }
}

const PractiseHere = ({ start }: { start: string }) => {
  const note = useRecordsWeek(start, { freshSince: 0 }).data?.note
  const row = note?.practise.find(entry => !entry.done)
  const word = note?.shadow.find(entry => !entry.done)
  const practise = async () => {
    if (!note) return
    const session = await import("@/lib/mentor-session-sync")
    if (row)
      session.startPracticeFromRecords({ overviewId: note.overviewId, period: note.period, rows: note.practise, row })
    else if (word)
      session.startShadowPractice({ overviewId: note.overviewId, week: start, words: note.shadow, word: word.word })
  }
  return (
    <Button size="sm" disabled={!row && !word} onClick={() => void practise()}>
      Practice
    </Button>
  )
}

const Actions = ({ bubble }: { bubble: Exclude<Bubble, null> }) => {
  const setOpen = useMentorPanel(state => state.setOpen)
  const pathname = usePathname()
  const router = useRouter()

  const go = (href: string) => {
    if (isRecordsPath(pathname)) router.replace(href)
    else router.push(href)
  }
  const open = (target: RecordsTarget) => go(recordsPath(target, "summary"))

  switch (bubble.kind) {
    case "goal":
      return (
        <Button size="sm" onClick={() => setOpen(true)}>
          Set goal
        </Button>
      )
    case "both":
      return (
        <>
          <Button size="sm" onClick={() => open({ kind: "day", day: bubble.day.period })}>
            Daily
          </Button>
          <Button variant="secondary" size="sm" onClick={() => open({ kind: "week", start: bubble.week.start })}>
            Weekly
          </Button>
        </>
      )
    case "week":
      return (
        <Button size="sm" onClick={() => open({ kind: "week", start: bubble.start })}>
          Read
        </Button>
      )
    case "day":
      return (
        <Button size="sm" onClick={() => open({ kind: "day", day: bubble.period })}>
          {bubble.empty ? "Open" : "Read"}
        </Button>
      )
    case "review":
      return (
        <Button size="sm" render={<Link href="/review" />}>
          Review
        </Button>
      )
    case "practise":
      return (
        <Button
          size="sm"
          onClick={() => go(`${recordsPath({ kind: "week", start: bubble.start }, "summary")}#${PRACTISE_NEXT_HASH}`)}
        >
          Practice
        </Button>
      )
    case "practise-here":
      return <PractiseHere start={bubble.start}></PractiseHere>
    case "continue":
      return (
        <Button size="sm" render={<EpisodeLink href={`/podcasts/${bubble.slug}`} />}>
          Continue
        </Button>
      )
  }
}

const BubbleCard = () => {
  const dismissed = useMentorPanel(state => state.dismissedBubbles)
  const dismiss = useMentorPanel(state => state.dismissBubble)
  const pathname = usePathname()
  const section = bubbleSectionOf(pathname)
  const [quiet, setQuiet] = useState<string | null>(null)
  if (quiet !== null && quiet !== section) setQuiet(null)
  const today = localDayKey(new Date())
  const bubble = bubbleOf(useBubbleInputs(pathname, today), dismissedOn(dismissed, today))
  if (!bubble || quiet === section) return null

  return (
    <div className="relative flex max-w-[min(19rem,calc(100vw-2rem))] flex-col gap-3 rounded-card border border-fg/10 bg-panel py-3 pr-1 pl-3 text-body after:absolute after:right-5 after:-bottom-1.5 after:size-3 after:rotate-45 after:border-r after:border-b after:border-fg/10 after:bg-panel">
      <div className="flex items-start gap-2">
        <p className={clsx("min-w-0 flex-1", bubble.kind === "continue" && "line-clamp-2")}>
          {bubbleText(bubble, today)}
        </p>
        <Button
          variant="icon-muted"
          aria-label="Dismiss"
          onClick={() => {
            bubbleIds(bubble).forEach(dismiss)
            setQuiet(section)
            focusLauncher()
          }}
          className="-my-2.5 shrink-0"
        >
          <X aria-hidden="true"></X>
        </Button>
      </div>
      <div className="flex gap-2">
        <Actions bubble={bubble}></Actions>
      </div>
    </div>
  )
}

const Launcher = () => {
  crashSwitch("launcher")
  const setOpen = useMentorPanel(state => state.setOpen)

  return (
    <div
      data-mentor-launcher-area=""
      className="pointer-events-none fixed right-4 bottom-[calc(var(--chrome-bottom,0px)+1rem)] z-panel flex flex-col items-end gap-3 mentor-open:hidden md:right-6 md:bottom-[calc(var(--chrome-bottom,0px)+1.5rem)] max-tablet:[html:has([data-site-bar])_&]:bottom-[max(1rem,env(safe-area-inset-bottom))] [html:has([data-site-search])_&]:invisible not-in-data-noting:*:pointer-events-auto in-data-noting:opacity-40"
    >
      <BubbleCard></BubbleCard>
      <Button
        {...{ [LAUNCHER_ATTRIBUTE]: "" }}
        variant="launcher"
        aria-label="Open mentor"
        onClick={() => setOpen(true)}
      >
        <MentorIcon className="size-6.5"></MentorIcon>
      </Button>
    </div>
  )
}

export default Launcher
