import fs from "fs"

import type { ReactNode } from "react"

import { ChromeFrame } from "@/components/ChromeFrame"
import SignedOutGoHome from "@/components/SignedOutGoHome"
import PhoneBar from "@/components/SiteNav/PhoneBar"
import SiteHeader from "@/components/SiteNav/SiteHeader"
import SiteSearch from "@/components/SiteSearch"
import type { EpisodeListEntry } from "@/lib/channels"

const SiteLayout = async ({ children }: { children: ReactNode }) => {
  const list: EpisodeListEntry[] = JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8"))
  const entries = list.map(
    ({
      id,
      slug,
      name,
      imageURL,
      imageBlur,
      publisher,
      channelSlug,
      channelImageURL,
      channelImageBlur,
      channelHost,
    }) => ({
      id,
      slug,
      name,
      imageURL,
      imageBlur,
      publisher,
      channelSlug,
      channelImageURL,
      channelImageBlur,
      channelHost,
    }),
  )

  return (
    <ChromeFrame
      hideOnScroll
      className="site-frame fixed inset-0 flex flex-col bg-page-gradient bg-page mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer wide:mentor-open:right-(--mentor-w)"
    >
      <SiteHeader></SiteHeader>
      {children}
      <PhoneBar></PhoneBar>
      <SiteSearch list={entries}></SiteSearch>
      <SignedOutGoHome></SignedOutGoHome>
    </ChromeFrame>
  )
}

export default SiteLayout
