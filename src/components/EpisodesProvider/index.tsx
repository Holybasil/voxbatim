"use client"

import { type ReactNode, createContext, useContext, useMemo } from "react"

import type { EpisodeListEntry } from "@/lib/channels"
import { crashSwitch } from "@/lib/crash-switch"

const EpisodesContext = createContext<EpisodeListEntry[]>([])
const BySlugContext = createContext<ReadonlyMap<string, EpisodeListEntry>>(new Map())

export const EpisodesProvider = ({ episodes, children }: { episodes: EpisodeListEntry[]; children: ReactNode }) => {
  crashSwitch("root")
  const bySlug = useMemo(() => new Map(episodes.map(episode => [episode.slug, episode])), [episodes])
  return (
    <EpisodesContext value={episodes}>
      <BySlugContext value={bySlug}>{children}</BySlugContext>
    </EpisodesContext>
  )
}

export const useEpisodes = () => useContext(EpisodesContext)

export const useEpisodeBySlug = () => useContext(BySlugContext)
