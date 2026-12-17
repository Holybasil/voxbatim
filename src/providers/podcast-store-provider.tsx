"use client"

import { useStore } from "zustand"

import { type ReactNode, createContext, useContext, useState } from "react"

import { useHydrated } from "@/hooks/use-hydrated"
import { completionForSlug, completionsView } from "@/lib/episode-completions-sync"
import { arrivesByLink, episodeIntent } from "@/lib/episode-intent"
import { resumePosition } from "@/lib/episode-progress"
import { progressFor, progressView } from "@/lib/episode-progress-sync"
import { lineIndexAt } from "@/lib/line-index"
import { type TranscriptSegment, findArrival } from "@/lib/sentence-audio"
import { arrivalSearch } from "@/stores/episode-navigation"
import { type PodcastArrival, type PodcastStore, createPodcastStore } from "@/stores/podcast"

export type PodcastStoreApi = ReturnType<typeof createPodcastStore>

export const PodcastStoreContext = createContext<PodcastStoreApi | undefined>(undefined)

export interface PodcastStoreProviderProps {
  slug: string
  transcriptSegments: TranscriptSegment[]
  children: ReactNode
}

const cachedArrival = (slug: string, segments: TranscriptSegment[]): PodcastArrival | undefined => {
  const intent = episodeIntent(arrivalSearch(`/podcasts/${slug}`))
  const sentence = findArrival(segments, intent)
  if (sentence?.ok) return { progress: sentence.startSeconds, lineIndex: sentence.index }
  if (sentence && arrivesByLink(intent)) return undefined
  if (!progressView().settled || !completionsView().settled) return undefined
  const position = resumePosition(progressFor(slug), completionForSlug(slug))
  if (position === null) return undefined
  return { progress: position, lineIndex: lineIndexAt(segments, position, { current: 0 }) }
}

/*
 * One store per *mounted provider*, which is why this page mounts it keyed by slug rather than the
 * app layout mounting it once — see CLAUDE.md.
 *
 * `useState` with a lazy initialiser rather than a `useRef` guard: identical lifetime (the initialiser
 * runs on the first render of an instance and never again), and it does not read a ref while
 * rendering, which is what `react-hooks/refs` flags. The setter is deliberately unused — the store is
 * created once and never replaced; replacing it would hand every consumer a new store and silently
 * reset the episode.
 */
export const PodcastStoreProvider = ({ slug, transcriptSegments, children }: PodcastStoreProviderProps) => {
  const hydrated = useHydrated()
  const [store] = useState<PodcastStoreApi>(() =>
    createPodcastStore(hydrated ? cachedArrival(slug, transcriptSegments) : undefined),
  )

  return <PodcastStoreContext value={store}>{children}</PodcastStoreContext>
}

export const usePodcastStore = <T,>(selector: (store: PodcastStore) => T = store => store as unknown as T): T => {
  const podcastStoreContext = useContext(PodcastStoreContext)

  if (!podcastStoreContext) {
    throw new Error(`usePodcastStore must be used within PodcastStoreProvider`)
  }

  return useStore(podcastStoreContext, selector)
}
