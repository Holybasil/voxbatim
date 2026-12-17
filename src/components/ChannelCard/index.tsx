import { ChevronRight } from "lucide-react"
import Image from "next/image"
import Link from "next/link"

import FadedCover from "@/components/FadedCover"
import { type Channel, blurPlaceholder } from "@/lib/channels"
import { cn } from "@/lib/utils"

/**
 * A channel as a square card on the home shelf (`tile`), or as a row on `/channels` (`row`), where the
 * full name has room.
 *
 * **It never shows a play control, in any state.** It used to grow one — an episode name and a
 * continue pill appeared once you were part-way through something in that channel — which made the
 * container look most like a leaf exactly when you were most likely to be looking at it. That
 * affordance moved to the home page's Continue shelf, where the thing it points at is an episode and can be
 * shaped like one.
 *
 * What is left is the pair that tells the two cards apart wherever they appear: an episode count and
 * a chevron here, a play pill there, both always present — plus the stacked edge below.
 */
const ChannelCard = ({
  channel,
  eager = false,
  className,
  mentorItem = false,
  layout = "tile",
}: {
  channel: Channel
  eager?: boolean
  className?: string
  mentorItem?: boolean
  layout?: "tile" | "row"
}) => {
  const name = channel.publisher || "Unknown channel"
  const count = (
    <>
      <span className="font-num">{channel.episodes.length}</span> episode{channel.episodes.length === 1 ? "" : "s"}
      <ChevronRight className="size-3.5" aria-hidden="true" />
    </>
  )
  /*
   * The stacked edge, and it earns its place by measurement rather than taste. With the count
   * line as the only difference, the two home-page bands read as twins on a wide screen — and a
   * channel borrows its newest episode's artwork, so at this library size the *same* three
   * covers appear twice in the same order. A deck seen from the left says "there is more inside
   * this one" before any text is read, which is the one thing a square cover cannot say.
   *
   * It overhangs 8px into the gap rather than shrinking the cover, so a row of channels sets its
   * gap 8px wider, 20px, to leave 12px showing between cards.
   */
  const edge = (
    <>
      <span aria-hidden="true" className="absolute inset-y-3 -right-2 w-2 rounded-r-cover bg-fg/25" />
      <span aria-hidden="true" className="absolute inset-y-1.5 -right-1 w-1.5 rounded-r-cover bg-fg/45" />
    </>
  )

  if (layout === "row") {
    return (
      <article data-mentor-item={mentorItem ? channel.channelSlug : undefined} className={className}>
        <Link href={`/channels/${channel.channelSlug}`} className="flex items-center gap-6 rounded-row px-1">
          <div className="relative shrink-0">
            {edge}
            <Image
              src={channel.imageURL}
              placeholder={blurPlaceholder(channel.imageBlur)}
              alt=""
              width={96}
              height={96}
              quality={90}
              loading={eager ? "eager" : "lazy"}
              className="relative size-[72px] rounded-cover md:size-24"
            />
          </div>
          <div className="min-w-0">
            <h3 className="text-body text-fg-soft">{name}</h3>
            <p className="inline-flex items-center gap-1 text-meta text-fg-muted">{count}</p>
          </div>
        </Link>
      </article>
    )
  }

  return (
    <article
      data-mentor-item={mentorItem ? channel.channelSlug : undefined}
      className={cn("relative w-[180px] shrink-0", className)}
    >
      <Link href={`/channels/${channel.channelSlug}`} className="block">
        {edge}
        <div className="relative aspect-square w-full transform-gpu [clip-path:inset(0_round_var(--radius-card))]">
          <FadedCover src={channel.imageURL} blur={channel.imageBlur} size={180} eager={eager} />
          <span
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-4/5 bg-linear-to-t from-scrim/80 via-scrim/50 to-transparent"
          />
          {/* The publisher is the channel's only name. `groupByChannel` yields "" for a row that has
              none, which would otherwise render as an untitled square. */}
          <div className="absolute inset-x-3 bottom-3 flex flex-col gap-1">
            <h3 className="line-clamp-2 text-body text-fg">{name}</h3>
            <p className="inline-flex items-center gap-1 text-meta text-fg/75">{count}</p>
          </div>
        </div>
      </Link>
    </article>
  )
}

export default ChannelCard
