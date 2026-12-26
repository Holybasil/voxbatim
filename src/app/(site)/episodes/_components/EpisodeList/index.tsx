"use client"

import { useEffect, useMemo, useState } from "react"

import EpisodeRow from "@/components/EpisodeRow"
import PageState from "@/components/PageState"
import { useResumedReach } from "@/components/PausedState"
import { useWarm } from "@/hooks/use-warm"
import type { EpisodeListEntry } from "@/lib/channels"
import { completionFor, newestFinishedFirst } from "@/lib/episode-completions"
import { pullCompletions, useCompletions } from "@/lib/episode-completions-sync"
import type { Reach } from "@/lib/pull"

import FinishedRows, {
  FinishedEmpty,
  FinishedSkeleton,
  RemovalError,
  ShowButton,
  useFinishedRemoval,
} from "../FinishedRows"
import { type Show, useShow } from "../ShowFilter"

const EpisodeBrowser = ({ episodes, show }: { episodes: EpisodeListEntry[]; show: Show }) => {
  const { rows: completions, settled, reach } = useCompletions()
  const { removalError, remove } = useFinishedRemoval()
  const warm = useWarm()
  const [pulled, setPull] = useState<Reach | null>(null)
  const pull = useResumedReach(pulled, reach)
  useEffect(() => {
    let live = true
    void pullCompletions().then(reach => {
      if (live) setPull(reach)
    })
    return () => {
      live = false
    }
  }, [])

  const retry = () => {
    setPull(null)
    void pullCompletions().then(setPull)
  }

  const filtered = useMemo(() => {
    if (show === "unfinished") return episodes.filter(episode => !completionFor(completions, episode.slug))
    if (show === "finished") {
      const bySlug = new Map(episodes.map(episode => [episode.slug, episode]))
      return newestFinishedFirst(completions).flatMap(completion => bySlug.get(completion.slug) ?? [])
    }
    return episodes
  }, [episodes, completions, show])

  const orphans = useMemo(() => {
    if (show !== "finished") return []
    const known = new Set(episodes.map(episode => episode.slug))
    return newestFinishedFirst(completions)
      .map(completion => completion.slug)
      .filter(slug => !known.has(slug))
  }, [episodes, completions, show])

  if (show === "unfinished" && !settled) {
    return (
      <div data-mentor-list="episodes" data-mentor-show={show} data-mentor-state="loading">
        <FinishedSkeleton></FinishedSkeleton>
      </div>
    )
  }

  if (show === "finished") {
    const empty = filtered.length === 0 && orphans.length === 0
    return (
      <div
        data-mentor-list="episodes"
        data-mentor-show={show}
        data-mentor-state={
          empty && (pull === null || pull === "unreachable" || pull === "paused") ? "loading" : undefined
        }
      >
        <RemovalError message={removalError}></RemovalError>
        {empty ? (
          <FinishedEmpty pull={reach === "signed-out" ? reach : pull} onRetry={retry}></FinishedEmpty>
        ) : (
          <FinishedRows episodes={filtered} orphans={orphans} remove={remove}></FinishedRows>
        )}
      </div>
    )
  }
  if (filtered.length === 0 && orphans.length === 0) {
    return (
      <div data-mentor-list="episodes" data-mentor-show={show}>
        <PageState voice={warm.voice} line={warm.line("unfinishedEmpty")}>
          <ShowButton show="finished">Show finished</ShowButton>
        </PageState>
      </div>
    )
  }

  return (
    <ul data-mentor-list="episodes" data-mentor-show={show} className="flex flex-col gap-6">
      {filtered.map(episode => (
        <li key={episode.slug} data-mentor-item={episode.slug}>
          <EpisodeRow episode={episode}></EpisodeRow>
        </li>
      ))}
    </ul>
  )
}

const AllEpisodes = ({ episodes }: { episodes: EpisodeListEntry[] }) => (
  <EpisodeBrowser episodes={episodes} show="all"></EpisodeBrowser>
)

export const EpisodesFallback = ({ episodes }: { episodes: EpisodeListEntry[] }) => (
  <>
    <div className="show-filtered:hidden">
      <AllEpisodes episodes={episodes}></AllEpisodes>
    </div>
    <div className="hidden show-filtered:block">
      <FinishedSkeleton></FinishedSkeleton>
    </div>
  </>
)

const EpisodeList = ({ episodes }: { episodes: EpisodeListEntry[] }) => {
  const [show] = useShow()
  useEffect(() => {
    delete document.documentElement.dataset.show
  }, [])
  return <EpisodeBrowser episodes={episodes} show={show}></EpisodeBrowser>
}

export default EpisodeList
