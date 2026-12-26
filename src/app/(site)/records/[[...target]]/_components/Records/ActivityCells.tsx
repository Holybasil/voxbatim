"use client"

import { Popover } from "@base-ui/react/popover"
import { ChevronRight } from "lucide-react"

import type { ReactNode } from "react"

import { useEpisodeBySlug } from "@/components/EpisodesProvider"
import { Button } from "@/components/ui/button"
import { listenedMinutesLabel } from "@/lib/listening"
import { type DayEpisodeRow, statsListens } from "@/lib/records"
import { plural } from "@/lib/records-build"

import { EpisodeLine } from "./parts"

const Cell = ({
  label,
  value,
  unit,
  children,
}: {
  label: string
  value: number | string
  unit?: string
  children?: ReactNode
}) => (
  <div className="flex min-w-0 flex-col gap-1">
    <p className="flex items-baseline gap-1">
      <span className="font-num text-caption text-fg">{value}</span>
      {unit && <span className="text-meta text-fg-muted">{unit}</span>}
    </p>
    <p className="text-meta text-fg-muted">{label}</p>
    {children}
  </div>
)

const Episodes = ({ episodes }: { episodes: DayEpisodeRow[] }) => {
  const covers = useEpisodeBySlug()
  const label = plural(episodes.length, "episode")
  if (episodes.length === 0)
    return (
      <p className="text-meta text-fg-muted">
        <span className="font-num">0</span> {label}
      </p>
    )
  return (
    <p className="text-meta">
      <Popover.Root>
        <Button render={<Popover.Trigger />} variant="text" size="inline" className="group">
          <span className="font-num">{episodes.length}</span> {label}
          <ChevronRight
            aria-hidden="true"
            className="ml-1 inline-block size-4 align-middle transition-transform duration-150 group-data-popup-open:rotate-90 motion-reduce:transition-none"
          ></ChevronRight>
        </Button>
        <Popover.Portal>
          <Popover.Positioner className="z-popup outline-hidden" sideOffset={8} collisionPadding={16} align="start">
            <Popover.Popup className="flex w-max max-w-(--available-width) origin-(--transform-origin) flex-col gap-2 rounded-card border border-fg/10 bg-panel p-4 outline-hidden transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0 tablet:max-w-96">
              {episodes.map(episode => (
                <EpisodeLine
                  key={episode.slug}
                  slug={episode.slug}
                  finished={episode.finished}
                  seconds={episode.seconds}
                  entry={covers.get(episode.slug)}
                ></EpisodeLine>
              ))}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </p>
  )
}

const ActivityCells = ({
  listenedSeconds,
  episodes,
  brief,
  saved,
  explained,
  reviewed,
  learned,
  shadowed,
}: {
  listenedSeconds: number
  episodes: DayEpisodeRow[]
  brief: DayEpisodeRow[] | undefined
  saved: number
  explained: number
  reviewed: number
  learned: number
  shadowed: number
}) => {
  const listens = statsListens(episodes, brief)
  const heard = [...listens.listed, ...listens.brief]
  const seconds = brief ? heard.reduce((sum, episode) => sum + episode.seconds, 0) : listenedSeconds
  return (
    <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
      <Cell label="Listening" value={listenedMinutesLabel(seconds)} unit="min">
        <Episodes episodes={heard}></Episodes>
      </Cell>
      <Cell label="Expressions saved" value={saved}>
        <p className="text-meta text-fg-muted">
          <span className="font-num">{explained}</span> {plural(explained, "line")} explained
        </p>
      </Cell>
      <Cell label="Reviewed" value={reviewed}>
        <p className="text-meta text-fg-muted">
          <span className="font-num">{learned}</span> learned
        </p>
      </Cell>
      <Cell label="Shadowed" value={shadowed} unit={plural(shadowed, "line")}></Cell>
    </div>
  )
}

export default ActivityCells
