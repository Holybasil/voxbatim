import fs from "fs"

import EmptyLibrary from "@/components/EmptyLibrary"
import PageShell from "@/components/PageShell"
import PreloadPulls from "@/components/PreloadPulls"
import { type EpisodeListEntry, toListEntry } from "@/lib/channels"

import HomeShelves from "./_components/HomeShelves"

/**
 * Three bands: what to carry on with, what is new, and the channels.
 *
 * The list JSON is still the one source. The bands are client components, because the first two need
 * progress and completions, which only arrive after mount.
 *
 * **There is no search box here.** Search is one panel every list page opens from the header.
 */
export default async function Home() {
  const list = (
    JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8")) as EpisodeListEntry[]
  ).map(toListEntry)

  return (
    <PageShell title="Voxbatim">
      {list.length === 0 ? (
        <EmptyLibrary></EmptyLibrary>
      ) : (
        <>
          <PreloadPulls endpoints={["/api/progress", "/api/completions"]}></PreloadPulls>
          <HomeShelves episodes={list}></HomeShelves>
        </>
      )}
    </PageShell>
  )
}
