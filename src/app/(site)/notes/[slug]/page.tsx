import fs from "fs"
import type { Metadata } from "next"

import { cache } from "react"

import PageShell from "@/components/PageShell"
import type { EpisodeListEntry } from "@/lib/channels"

import EpisodeNotes from "./_components/EpisodeNotes"

const readList = cache(async (): Promise<EpisodeListEntry[]> =>
  JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8")),
)

export async function generateStaticParams() {
  return (await readList()).map(({ slug }) => ({ slug }))
}

type Params = Promise<{ slug: string }>

const nameOf = async (slug: string) => (await readList()).find(episode => episode.slug === slug)?.name ?? slug

export const generateMetadata = async (props: { params: Params }): Promise<Metadata> => {
  const { slug } = await props.params
  return { title: `${await nameOf(slug)} · Notes` }
}

const EpisodeNotesPage = async (props: { params: Params }) => {
  const { slug } = await props.params
  return (
    <PageShell title={await nameOf(slug)}>
      <EpisodeNotes slug={slug}></EpisodeNotes>
    </PageShell>
  )
}

export default EpisodeNotesPage
