"use client"

import clsx from "clsx"
import Image from "next/image"
import Link from "next/link"

import type { ReactNode } from "react"

import EpisodeLink from "@/components/EpisodeLink"
import { Skeleton } from "@/components/ui/skeleton"
import { type CaptionRef, captionHref } from "@/lib/caption-search"
import { type Channel, type EpisodeListEntry, blurPlaceholder } from "@/lib/channels"
import type { ExpressionHit, Range } from "@/lib/site-search"
import { unitHref } from "@/lib/unit-params"
import { formatClock } from "@/utils"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import Highlighted from "./Highlighted"

export const ROW =
  "flex min-w-0 items-center gap-3 rounded-row px-2 py-2 outline-hidden hover:bg-fg/5 focus-visible:bg-fg/5"
const LINE_ROW =
  "flex min-w-0 items-baseline gap-3 rounded-row px-2 py-2 outline-hidden hover:bg-fg/5 focus-visible:bg-fg/5"

export const GroupTitle = ({ children }: { children: ReactNode }) => (
  <h2 className="text-label font-medium text-fg-muted">{children}</h2>
)

export const ExpressionRow = ({
  hit,
  episodeName,
  onPick,
}: {
  hit: ExpressionHit
  episodeName: string
  onPick: () => void
}) => (
  <Link href={unitHref(hit.unit.id)} onClick={onPick} className={ROW}>
    <div className="min-w-0 flex-1">
      <p className="truncate text-body font-medium text-fg">
        <Highlighted text={hit.title} ranges={hit.titleRanges}></Highlighted>
        {hit.sense && (
          <span lang={LEARNER_LANGUAGE} className="font-normal text-fg-muted">
            {" · "}
            <Highlighted text={hit.sense} ranges={hit.senseRanges}></Highlighted>
          </span>
        )}
      </p>
      {hit.sentence && (
        <p className="truncate text-meta text-fg-muted">
          <Highlighted text={hit.sentence} ranges={hit.sentenceRanges}></Highlighted>
        </p>
      )}
      {episodeName && <p className="truncate text-label text-fg-muted">{episodeName}</p>}
    </div>
  </Link>
)

export const Cover = ({ src, blur }: { src: string; blur?: string }) => (
  <Image
    src={src}
    placeholder={blurPlaceholder(blur)}
    alt=""
    width={44}
    height={44}
    quality={90}
    className="size-11 shrink-0 rounded-cover object-cover"
  />
)

export const EpisodeRow = ({
  episode,
  ranges = [],
  onPick,
}: {
  episode: EpisodeListEntry
  ranges?: readonly Range[]
  onPick: () => void
}) => (
  <EpisodeLink href={`/podcasts/${episode.slug}`} onClick={onPick} className={`${ROW} flex-1`}>
    <Cover src={episode.imageURL} blur={episode.imageBlur}></Cover>
    <div className="min-w-0 flex-1">
      {episode.publisher && <p className="truncate text-meta text-fg-muted">{episode.publisher}</p>}
      <p className="truncate text-body font-medium text-fg">
        <Highlighted text={episode.name} ranges={ranges}></Highlighted>
      </p>
    </div>
  </EpisodeLink>
)

export const ChannelRow = ({
  channel,
  ranges = [],
  onPick,
}: {
  channel: Channel
  ranges?: readonly Range[]
  onPick: () => void
}) => (
  <Link href={`/channels/${channel.channelSlug}`} onClick={onPick} className={ROW}>
    <Cover src={channel.imageURL} blur={channel.imageBlur}></Cover>
    <div className="min-w-0 flex-1">
      <p className="truncate text-body font-medium text-fg">
        <Highlighted text={channel.publisher} ranges={ranges}></Highlighted>
      </p>
      <p className="truncate text-meta text-fg-muted">
        <span className="font-num">{channel.episodes.length}</span> episode
        {channel.episodes.length === 1 ? "" : "s"}
      </p>
    </div>
  </Link>
)

export const CaptionRow = ({
  line,
  text,
  ranges,
  onPick,
}: {
  line: CaptionRef
  text: string
  ranges: readonly Range[]
  onPick: () => void
}) => (
  <EpisodeLink href={captionHref({ slug: line.slug, text, n: line.n })} onClick={onPick} className={LINE_ROW}>
    <span className="flex w-11 shrink-0 justify-end font-num text-meta whitespace-nowrap text-fg-muted">
      {formatClock(line.t)}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-body text-fg">
        <Highlighted text={text} ranges={ranges}></Highlighted>
      </span>
      {line.zh && (
        <span lang={LEARNER_LANGUAGE} className="block text-meta text-fg-muted">
          {line.zh}
        </span>
      )}
    </span>
  </EpisodeLink>
)

export const RecentSentenceRow = ({
  line,
  text,
  episode,
  onPick,
}: {
  line: Pick<CaptionRef, "slug" | "n" | "t">
  text: string
  episode: EpisodeListEntry
  onPick: () => void
}) => (
  <EpisodeLink href={captionHref({ slug: line.slug, text, n: line.n })} onClick={onPick} className={ROW}>
    <Cover src={episode.imageURL} blur={episode.imageBlur}></Cover>
    <div className="min-w-0 flex-1">
      <p className="truncate text-body font-medium text-fg">{text}</p>
      <p className="flex min-w-0 gap-1 text-meta text-fg-muted">
        <span className="truncate">{episode.name}</span>
        <span className="shrink-0">
          · <span className="font-num">{formatClock(line.t)}</span>
        </span>
      </p>
    </div>
  </EpisodeLink>
)

export const CaptionRowSkeleton = () => (
  <div aria-hidden="true" className="flex gap-3 px-2 py-2">
    <span className="flex w-11 shrink-0 justify-end pt-1">
      <Skeleton className="h-3 w-9"></Skeleton>
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
      <Skeleton className="h-4 w-4/5"></Skeleton>
      <Skeleton className="h-3 w-3/5"></Skeleton>
    </span>
  </div>
)

export const RowSkeleton = ({ cover = false }: { cover?: boolean }) => (
  <div aria-hidden="true" className="flex items-center gap-3 px-2 py-2">
    {cover && <Skeleton className="size-11 shrink-0 rounded-cover"></Skeleton>}
    <span className={clsx("flex min-w-0 flex-1 gap-2", cover ? "flex-col-reverse" : "flex-col")}>
      <Skeleton className="h-4 w-2/5"></Skeleton>
      <Skeleton className="h-3 w-3/5"></Skeleton>
    </span>
  </div>
)
