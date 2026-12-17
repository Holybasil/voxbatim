"use client"

import clsx from "clsx"
import { ArrowUpRight } from "lucide-react"
import Image from "next/image"
import Link from "next/link"

import type { ComponentProps, ReactNode } from "react"

import EpisodeLink from "@/components/EpisodeLink"
import TailClamp from "@/components/TailClamp"
import { Button } from "@/components/ui/button"
import { type EpisodeListEntry, blurPlaceholder } from "@/lib/channels"
import { formatListened } from "@/lib/listening"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"

export const COVER_PX = 64

export const FinishedMark = ({ className }: { className: string }) => (
  <svg viewBox="0 0 24 24" className={clsx("absolute", className)} aria-hidden="true">
    <circle cx="12" cy="12" r="11" className="fill-fg"></circle>
    <path
      d="m7 12.5 3.5 3.5 6.5-7"
      className="fill-none stroke-on-fg"
      strokeWidth={3.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    ></path>
  </svg>
)

export const RecordLink = ({ href, ...props }: Omit<ComponentProps<"a">, "href"> & { href: string }) =>
  href.startsWith("/podcasts/") ? (
    <EpisodeLink href={href} {...props}></EpisodeLink>
  ) : (
    <Link href={href} {...props}></Link>
  )

export const Num = ({ children }: { children: ReactNode }) => <span className="font-num">{children}</span>

export const EpisodeLine = ({
  slug,
  finished,
  seconds,
  entry,
}: {
  slug: string
  finished: boolean
  seconds: number
  entry: EpisodeListEntry | undefined
}) => (
  <RecordLink href={`/podcasts/${slug}`} className="flex items-center gap-3">
    <span className="relative size-10 shrink-0 overflow-hidden rounded-cover bg-fg/5">
      {entry?.imageURL && (
        <Image
          src={entry.imageURL}
          placeholder={blurPlaceholder(entry.imageBlur)}
          alt=""
          width={COVER_PX}
          height={COVER_PX}
          quality={90}
          className={clsx("size-full object-cover", !finished && "opacity-50")}
        ></Image>
      )}
      {finished && <FinishedMark className="top-0.5 right-0.5 size-3.5"></FinishedMark>}
    </span>
    <span className="flex min-w-0 flex-1 flex-col">
      <TailClamp
        text={entry?.name ?? slug}
        lines={2}
        className="text-meta text-fg"
        tail={
          <>
            <ArrowUpRight aria-hidden="true" className="ml-1 inline-block size-4 align-middle text-fg"></ArrowUpRight>
            {finished && <span className="sr-only">, finished</span>}
          </>
        }
      ></TailClamp>
    </span>
    {seconds > 0 && <span className="shrink-0 font-num text-label text-fg-muted">{formatListened(seconds)}</span>}
  </RecordLink>
)

export const Paragraphs = ({ paragraphs }: { paragraphs: readonly string[] }) => (
  <div lang={LEARNER_LANGUAGE} className="flex flex-col gap-3">
    {paragraphs.map((paragraph, index) => (
      <p key={index} className="text-body text-fg">
        {paragraph}
      </p>
    ))}
  </div>
)

export const LoadFailed = ({ what, onRetry }: { what: string; onRetry: () => void }) => (
  <div className="flex flex-col items-center gap-3 py-8">
    <p role="alert" className="text-meta text-fg-muted">
      Couldn&rsquo;t load this {what}
    </p>
    <Button onClick={onRetry}>Try again</Button>
  </div>
)
