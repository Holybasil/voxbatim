"use client"

import { Menu } from "@base-ui/react/menu"
import { RotateCcw } from "lucide-react"
import Image from "next/image"

import { useRef } from "react"

import CountdownMenu, { type CountdownMenuActions } from "@/components/CountdownMenu"
import EpisodeLink from "@/components/EpisodeLink"
import ListenPill from "@/components/ListenPill"
import { Button } from "@/components/ui/button"
import { MoreDots } from "@/components/ui/more-dots"
import { type EpisodeListEntry, blurPlaceholder } from "@/lib/channels"
import { markUnplayed } from "@/lib/episode-progress-sync"

const ContinueCard = ({ episode }: { episode: EpisodeListEntry }) => {
  const menu = useRef<CountdownMenuActions>(null)
  const leave = () => menu.current?.confirmNow()

  return (
    <article className="relative h-34 w-80 shrink-0 md:h-38 md:w-105">
      <EpisodeLink
        onClickCapture={leave}
        prefetch
        href={`/podcasts/${episode.slug}`}
        className="absolute inset-0 flex items-start gap-3 rounded-card bg-fg/5 p-3 outline-hidden transition-colors hover:bg-fg/8 focus-visible:ring-2 focus-visible:ring-focus"
      >
        <Image
          src={episode.imageURL}
          placeholder={blurPlaceholder(episode.imageBlur)}
          alt=""
          width={128}
          height={128}
          quality={90}
          className="size-28 shrink-0 rounded-cover md:size-32"
        />
        <div className="min-w-0">
          <p className="line-clamp-1 text-meta text-fg-muted">{episode.publisher}</p>
          <h3 className="line-clamp-2 text-body text-fg">{episode.name}</h3>
        </div>
      </EpisodeLink>

      <div onClickCapture={leave} className="absolute bottom-3 left-34 flex min-h-8 items-center md:left-38">
        <ListenPill slug={episode.slug} durationSeconds={episode.durationSeconds} prefetch />
      </div>

      <CountdownMenu
        label="Mark as unplayed"
        icon={RotateCcw}
        confirmOnLeave
        actionsRef={menu}
        onConfirm={() => void markUnplayed(episode.slug, episode.durationSeconds)}
      >
        <Button
          render={<Menu.Trigger></Menu.Trigger>}
          variant="icon"
          className="absolute right-1.5 bottom-1.5"
          aria-label={`Actions for “${episode.name}”`}
        >
          <MoreDots></MoreDots>
        </Button>
      </CountdownMenu>
    </article>
  )
}

export default ContinueCard
