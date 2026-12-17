import fs from "fs"
import type { Metadata } from "next"

import { Suspense } from "react"

import EmptyLibrary from "@/components/EmptyLibrary"
import PageShell from "@/components/PageShell"
import { type EpisodeListEntry, byAddedDesc, toListEntry } from "@/lib/channels"

import EpisodeList, { EpisodesFallback } from "./_components/EpisodeList"
import ShowFilter, { FilteredScript, ShowFilterFallback } from "./_components/ShowFilter"

export const metadata: Metadata = { title: "Episodes" }

/**
 * Every episode, filtered by whether it is finished.
 *
 * Prerendered from disk like the rest, so a newly ingested episode needs a build to appear here.
 * The list is ordered once on the server; the client half only filters it.
 */
const EpisodesPage = async () => {
  const list = JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8")) as EpisodeListEntry[]
  const episodes = byAddedDesc(list.map(toListEntry))

  if (episodes.length === 0) {
    return (
      <PageShell title="Episodes">
        <EmptyLibrary></EmptyLibrary>
      </PageShell>
    )
  }

  return (
    <PageShell
      title="Episodes"
      filter={
        <Suspense fallback={<ShowFilterFallback></ShowFilterFallback>}>
          <ShowFilter></ShowFilter>
        </Suspense>
      }
    >
      <FilteredScript></FilteredScript>
      <Suspense fallback={<EpisodesFallback episodes={episodes}></EpisodesFallback>}>
        <EpisodeList episodes={episodes}></EpisodeList>
      </Suspense>
    </PageShell>
  )
}

export default EpisodesPage
