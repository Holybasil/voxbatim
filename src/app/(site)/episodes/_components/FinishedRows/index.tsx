"use client"

import { Menu } from "@base-ui/react/menu"
import { RotateCcw } from "lucide-react"

import { type ReactNode, useState } from "react"

import CountdownMenu from "@/components/CountdownMenu"
import EpisodeRow from "@/components/EpisodeRow"
import FinishedDate from "@/components/FinishedDate"
import PageState from "@/components/PageState"
import PausedState from "@/components/PausedState"
import { Button } from "@/components/ui/button"
import { MoreDots } from "@/components/ui/more-dots"
import { Skeleton } from "@/components/ui/skeleton"
import { useWarm } from "@/hooks/use-warm"
import type { EpisodeListEntry } from "@/lib/channels"
import { pausedRefusal, pausedUntilOfError } from "@/lib/db-paused"
import { useUnmarkFinished } from "@/lib/episode-completions-sync"
import { type Reach, reachOf } from "@/lib/pull"
import { signInHref } from "@/lib/sign-in-href"

import { type Show, useShow } from "../ShowFilter"

export const ShowButton = ({ show, children }: { show: Show; children: ReactNode }) => {
  const [, setShow] = useShow()
  return <Button onClick={() => void setShow(show)}>{children}</Button>
}

const SKELETON_ROWS = [0, 1]

export const FinishedSkeleton = () => (
  <ul aria-hidden="true" className="flex flex-col gap-6">
    {SKELETON_ROWS.map(row => (
      <li key={row}>
        <div className="flex items-center gap-4 px-1">
          <Skeleton className="size-18 shrink-0 rounded-cover"></Skeleton>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/3"></Skeleton>
            <Skeleton className="h-5 w-2/3"></Skeleton>
          </div>
        </div>
      </li>
    ))}
  </ul>
)

export const FinishedEmpty = ({ pull, onRetry }: { pull: Reach | null; onRetry: () => void }) => {
  const warm = useWarm()
  if (pull === null) return <FinishedSkeleton></FinishedSkeleton>

  if (pull === "paused") return <PausedState what="what you’ve finished can’t be shown" sub={false}></PausedState>

  if (pull === "unreachable") {
    return (
      <PageState
        voice={warm.voice}
        line="Couldn’t reach the server, so this list can’t show what you’ve finished."
        sub="Nothing is lost. It lives in the database, not in this browser."
      >
        <Button onClick={onRetry}>Try again</Button>
      </PageState>
    )
  }

  if (pull === "signed-out") {
    return (
      <div className="max-w-prose">
        <p className="text-meta text-fg-muted">
          Finished episodes live on the server, so this list needs you signed in. Listening, captions and translations
          don&rsquo;t.
        </p>
        <Button render={<a href={signInHref("/episodes?show=finished")} />} className="mt-4">
          Sign in
        </Button>
      </div>
    )
  }

  return (
    <PageState voice={warm.voice} line={warm.line("finishedEmpty")} sub="Mark one finished from the player’s menu.">
      <ShowButton show="all">Show all episodes</ShowButton>
    </PageState>
  )
}

const RowMenu = ({ name, onUnmark }: { name: string; onUnmark: () => void }) => (
  <CountdownMenu label="Mark as unfinished" icon={RotateCcw} onConfirm={onUnmark}>
    <Button
      render={<Menu.Trigger></Menu.Trigger>}
      variant="icon"
      className="shrink-0"
      aria-label={`Actions for “${name}”`}
    >
      <MoreDots></MoreDots>
    </Button>
  </CountdownMenu>
)

export const useFinishedRemoval = () => {
  const unmark = useUnmarkFinished()
  const [removalError, setRemovalError] = useState<string | null>(null)

  const remove = (slug: string, name: string) => {
    setRemovalError(null)
    void unmark.mutateAsync(slug).catch((error: unknown) => {
      const reach = reachOf(error)
      setRemovalError(
        reach === "signed-out"
          ? `Couldn’t unmark “${name}”. This browser is signed out.`
          : reach === "paused"
            ? pausedRefusal("unmark", name, pausedUntilOfError(error))
            : `Couldn’t unmark “${name}”. The server wasn’t reachable.`,
      )
    })
  }

  return { removalError, remove }
}

export const RemovalError = ({ message }: { message: string | null }) =>
  message === null ? null : (
    <p role="alert" className="mb-4 shrink-0 text-meta text-fg-muted">
      {message}
    </p>
  )

const FinishedRows = ({
  episodes,
  orphans,
  remove,
}: {
  episodes: EpisodeListEntry[]
  orphans: string[]
  remove: (slug: string, name: string) => void
}) => (
  <ul className="flex flex-col gap-6">
    {episodes.map(episode => (
      <li key={episode.slug} data-mentor-item={episode.slug}>
        <EpisodeRow
          episode={episode}
          tail={<RowMenu name={episode.name} onUnmark={() => remove(episode.slug, episode.name)}></RowMenu>}
        ></EpisodeRow>
      </li>
    ))}
    {orphans.map(slug => (
      <li key={slug} data-mentor-item={slug}>
        <article className="flex items-center gap-4 px-1">
          <div aria-hidden="true" className="size-18 shrink-0 rounded-cover bg-fg/5" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-body text-fg-soft">{slug}</h3>
            <FinishedDate slug={slug}></FinishedDate>
          </div>
          <div className="flex min-h-8 shrink-0 items-center">
            <RowMenu name={slug} onUnmark={() => remove(slug, slug)}></RowMenu>
          </div>
        </article>
      </li>
    ))}
  </ul>
)

export default FinishedRows
