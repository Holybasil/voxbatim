"use client"

import { MotionConfig } from "motion/react"
import * as m from "motion/react-m"

import { useEffect, useMemo, useState } from "react"

import ChannelCard from "@/components/ChannelCard"
import ContinueCard from "@/components/ContinueCard"
import NewEpisodeCard from "@/components/NewEpisodeCard"
import Shelf from "@/components/Shelf"
import { useMe } from "@/hooks/use-me"
import { type EpisodeListEntry, groupByChannel, homeShelves } from "@/lib/channels"
import { crashSwitch } from "@/lib/crash-switch"
import { useCompletions } from "@/lib/episode-completions-sync"
import { useProgress } from "@/lib/episode-progress-sync"

const COUNT = 12

const LAYOUT_TRANSITION = { layout: { duration: 0.45, ease: [0.32, 0.72, 0, 1] as const } }

const ContinueSkeleton = () => (
  <div
    aria-hidden="true"
    className="flex h-34 w-80 shrink-0 gap-3 rounded-card bg-fg/5 p-3 motion-safe:animate-pulse md:h-38 md:w-105"
  >
    <div className="size-28 shrink-0 rounded-cover bg-fg/10 md:size-32" />
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="mt-0.5 h-3 w-24 rounded-mark bg-fg/10" />
      <div className="mt-2 h-3 w-full rounded-mark bg-fg/10" />
      <div className="mt-2.5 h-3 w-2/3 rounded-mark bg-fg/10" />
      <div className="mt-auto h-8 w-26 rounded-full bg-fg/10" />
    </div>
  </div>
)

const HomeShelves = ({ episodes }: { episodes: EpisodeListEntry[] }) => {
  crashSwitch("page")
  const progress = useProgress()
  const completions = useCompletions()
  const signedOut = useMe().status === "signed-out"
  const { continuing, fresh } = homeShelves(episodes, progress.rows, COUNT, completions.rows)
  const channels = useMemo(() => groupByChannel(episodes), [episodes])

  const arranged = progress.settled && completions.settled
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    if (!arranged || animate) return
    const frame = requestAnimationFrame(() => setAnimate(true))
    return () => cancelAnimationFrame(frame)
  }, [arranged, animate])

  return (
    <MotionConfig reducedMotion="user">
      {!signedOut && !(arranged && continuing.length === 0) && (
        <Shelf title="Continue" className="mb-12" scrollable>
          {!arranged ? (
            <>
              <ContinueSkeleton></ContinueSkeleton>
              <ContinueSkeleton></ContinueSkeleton>
            </>
          ) : (
            continuing.map(episode => (
              <m.div
                key={episode.slug}
                layout={animate ? "position" : false}
                transition={LAYOUT_TRANSITION}
                className="flex shrink-0"
              >
                <ContinueCard episode={episode}></ContinueCard>
              </m.div>
            ))
          )}
        </Shelf>
      )}

      <Shelf title="Episodes" href="/episodes" className="mb-12" scrollable>
        {fresh.length === 0 ? (
          <p className="py-6 text-meta text-fg-muted">
            {continuing.length === 0
              ? "You’ve finished every episode here. Well done."
              : "No new episodes yet. They’ll show up here as they come out."}
          </p>
        ) : (
          fresh.map((episode, index) => (
            <m.div
              key={episode.slug}
              layout={animate ? "position" : false}
              transition={LAYOUT_TRANSITION}
              className="flex shrink-0"
            >
              <NewEpisodeCard episode={episode} eager={index === 0}></NewEpisodeCard>
            </m.div>
          ))
        )}
      </Shelf>

      <Shelf title="Channels" href="/channels" rowClassName="gap-5" scrollable>
        {channels.map(channel => (
          <ChannelCard key={channel.channelSlug} channel={channel}></ChannelCard>
        ))}
      </Shelf>
    </MotionConfig>
  )
}

export default HomeShelves
