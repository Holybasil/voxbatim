import Image from "next/image"

import type { ReactNode } from "react"

import EpisodeLink from "@/components/EpisodeLink"
import FinishedDate from "@/components/FinishedDate"
import ListenPill from "@/components/ListenPill"
import { type EpisodeListEntry, blurPlaceholder, formatListDate } from "@/lib/channels"

/**
 * An episode as a row, for the two list pages.
 *
 * A square crams row-shaped data — a long title, a date, a length, a play control — into a caption
 * under a picture. A row gives each of them somewhere to go, and it is also what separates these
 * pages from the home page's shelves at a glance.
 *
 * **The meta line carries no duration.** `ListenPill` already prints one and its number is
 * state-aware: the whole length before you start, what is left in the middle, the whole length again
 * once you have finished. A static length beside it would read as a contradiction on every row
 * someone is part-way through.
 */
const EpisodeRow = ({
  episode,
  showPublisher = true,
  tail,
}: {
  episode: EpisodeListEntry
  /** Off on a channel page, where every row would repeat the same name. */
  showPublisher?: boolean
  tail?: ReactNode
}) => {
  const date = formatListDate(episode.date)
  const publisher = showPublisher ? episode.publisher : null

  return (
    <article className="flex items-center gap-4 px-1">
      <EpisodeLink href={`/podcasts/${episode.slug}`} className="flex min-w-0 flex-1 items-center gap-4 rounded-row">
        <Image
          src={episode.imageURL}
          placeholder={blurPlaceholder(episode.imageBlur)}
          alt=""
          width={72}
          height={72}
          quality={90}
          className="size-[72px] shrink-0 rounded-cover"
        />
        <div className="min-w-0">
          <p className="flex min-w-0 items-center gap-1 text-meta text-fg-muted">
            {publisher && <span className="truncate">{publisher}</span>}
            {publisher && date && <span aria-hidden="true">·</span>}
            {date && <span className="shrink-0">{date}</span>}
          </p>
          <h3 className="line-clamp-2 text-body text-fg-soft">{episode.name}</h3>
          <FinishedDate slug={episode.slug}></FinishedDate>
        </div>
      </EpisodeLink>

      {/* Sibling, not child — a nested anchor loses the `?play=1` the pill exists to carry. */}
      <div className="flex min-h-8 shrink-0 items-center">
        {tail ?? <ListenPill slug={episode.slug} durationSeconds={episode.durationSeconds} />}
      </div>
    </article>
  )
}

export default EpisodeRow
