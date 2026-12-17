import fs from "fs"
import type { Metadata } from "next"

import ChannelCard from "@/components/ChannelCard"
import EmptyLibrary from "@/components/EmptyLibrary"
import PageShell from "@/components/PageShell"
import { groupByChannel } from "@/lib/channels"

export const metadata: Metadata = { title: "All channels" }

/**
 * Every channel, in the same order the home page's band uses.
 *
 * Entirely server-rendered: a channel card carries an episode count and never a play control, so
 * nothing on this page needs to know anything per-visitor. It sits alongside `[channelSlug]/` in the
 * same segment, which App Router allows — the static page wins for `/channels` itself.
 */
const ChannelsPage = async () => {
  const list = JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8"))
  const channels = groupByChannel(list)

  if (channels.length === 0) {
    return (
      <PageShell title="All channels">
        <EmptyLibrary></EmptyLibrary>
      </PageShell>
    )
  }

  return (
    <PageShell title="All channels">
      <div data-mentor-list="channels" className="grid gap-x-5 gap-y-4 md:grid-cols-2 md:gap-y-6">
        {channels.map((channel, index) => (
          // The first cover is this page's LCP element; the rest stay lazy.
          <ChannelCard
            key={channel.channelSlug}
            channel={channel}
            eager={index === 0}
            layout="row"
            mentorItem
          ></ChannelCard>
        ))}
      </div>
    </PageShell>
  )
}

export default ChannelsPage
