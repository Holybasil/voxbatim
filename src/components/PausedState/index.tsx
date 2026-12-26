"use client"

import Link from "next/link"

import EpisodeLink from "@/components/EpisodeLink"
import PageState, { PageStateContent } from "@/components/PageState"
import { useWarm } from "@/hooks/use-warm"
import { pausedClause } from "@/lib/db-paused"
import type { Reach } from "@/lib/pull"
import { useNotices } from "@/stores/notices"

const LINK = "text-fg underline underline-offset-4"

export const usePausedLine = (what: string) => {
  const until = useNotices(state => state.pausedUntil)
  return `${pausedClause(until)}, so ${what}.`
}

export const useResumedReach = (pulled: Reach | null, live: Reach | null) => {
  const paused = useNotices(state => state.paused)
  return pulled === "paused" && !paused ? (live === "paused" ? null : live) : pulled
}

const ListenMeanwhile = () => (
  <>
    Listen to{" "}
    <Link href="/episodes" className={LINK}>
      an episode
    </Link>{" "}
    in the meantime.
  </>
)

const GoToListen = ({ slug }: { slug: string }) => (
  <EpisodeLink href={`/podcasts/${slug}`} className={LINK}>
    Go to listen
  </EpisodeLink>
)

interface Props {
  what: string
  content?: boolean
  placement?: "page" | "in-flow"
  slug?: string
  sub?: boolean
}

const PausedState = ({ what, content = false, placement, slug, sub: withSub = true }: Props) => {
  const warm = useWarm()
  const line = usePausedLine(what)
  const sub = !withSub ? undefined : slug ? <GoToListen slug={slug}></GoToListen> : <ListenMeanwhile></ListenMeanwhile>
  return content ? (
    <PageStateContent voice={warm.voice} line={line} sub={sub}></PageStateContent>
  ) : (
    <PageState placement={placement} voice={warm.voice} line={line} sub={sub}></PageState>
  )
}

export default PausedState
