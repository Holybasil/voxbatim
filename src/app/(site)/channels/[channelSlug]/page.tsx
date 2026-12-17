import fs from "fs"
import type { Metadata } from "next"
import Image from "next/image"
import { notFound } from "next/navigation"

import { cache } from "react"

import EpisodeRow from "@/components/EpisodeRow"
import PageShell from "@/components/PageShell"
import { blurPlaceholder, findChannel, groupByChannel } from "@/lib/channels"

const readList = cache(async () => JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8")))

/**
 * One channel's episodes.
 *
 * Prerendered from disk, the same as every other page here — a channel that does not exist in the
 * built list 404s rather than being rendered on demand. **A newly ingested episode from a new channel
 * therefore needs a build before its channel page exists**, which is the trade already documented for
 * the others.
 */
export async function generateStaticParams() {
  return groupByChannel(await readList()).map(({ channelSlug }) => ({ channelSlug }))
}

export const dynamicParams = false

type Params = Promise<{ channelSlug: string }>

export const generateMetadata = async (props: { params: Params }): Promise<Metadata> => {
  const { channelSlug } = await props.params
  const channel = findChannel(groupByChannel(await readList()), channelSlug)
  return { title: channel?.publisher || "Unknown channel" }
}

const ChannelPage = async (props: { params: Params }) => {
  const { channelSlug } = await props.params
  const channel = findChannel(groupByChannel(await readList()), channelSlug)

  // dynamicParams = false already refuses unknown slugs; this covers the window where a build has
  // the param but the list no longer has the channel, which would otherwise throw on `.episodes`.
  if (!channel) notFound()

  return (
    <PageShell title={channel.publisher || "Unknown channel"}>
      <div className="mb-8 flex items-center gap-6">
        <Image
          src={channel.imageURL}
          placeholder={blurPlaceholder(channel.imageBlur)}
          alt=""
          width={120}
          height={120}
          quality={90}
          preload
          className="size-[120px] shrink-0 rounded-cover"
        />
        <div className="min-w-0">
          <p className="text-title font-medium text-fg">{channel.publisher || "Unknown channel"}</p>
          {channel.host && <p className="truncate text-body text-fg-muted">{channel.host}</p>}
          <p className="mt-1 text-meta text-fg-muted">
            <span className="font-num">{channel.episodes.length}</span> episode
            {channel.episodes.length === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      <ul data-mentor-list="channel" data-mentor-channel={channel.channelSlug} className="flex flex-col gap-6">
        {channel.episodes.map(episode => (
          <li key={episode.slug} data-mentor-item={episode.slug}>
            {/* Every row here would repeat the same publisher, so the meta line is just the date. */}
            <EpisodeRow episode={episode} showPublisher={false}></EpisodeRow>
          </li>
        ))}
      </ul>
    </PageShell>
  )
}

export default ChannelPage
