"use client"

import Image from "next/image"
import Link from "next/link"
import { useParams } from "next/navigation"

import { useEffect } from "react"

import { ChromeBar, ChromeFrame } from "@/components/ChromeFrame"
import { useEpisodes } from "@/components/EpisodesProvider"
import PageHeader from "@/components/PageHeader"
import { Button } from "@/components/ui/button"
import { blurPlaceholder } from "@/lib/channels"
import { disarmCrashSwitch } from "@/lib/crash-switch"
import { markOffline } from "@/stores/notices"

const EpisodeError = ({ error, retry }: { error: unknown; retry: () => void }) => {
  const { slug } = useParams<{ slug: string }>()
  const episode = useEpisodes().find(entry => entry.slug === slug)

  useEffect(() => {
    console.error(error)
  }, [error])

  const tryAgain = () => {
    if (navigator.onLine) {
      disarmCrashSwitch()
      retry()
    } else markOffline()
  }

  return (
    <ChromeFrame initial={{ top: 56, bottom: 0 }} className="fixed inset-0 flex flex-col bg-page-gradient bg-page">
      <ChromeBar edge="top">
        <PageHeader
          size="body"
          title={episode?.name ?? ""}
          back={{ href: "/", label: "Back" }}
          leading={
            episode && (
              <Image
                src={episode.imageURL}
                placeholder={blurPlaceholder(episode.imageBlur)}
                alt=""
                width={36}
                height={36}
                quality={90}
                className="size-8 shrink-0 rounded-cover object-cover md:size-9"
              />
            )
          }
        ></PageHeader>
      </ChromeBar>
      <main
        role="alert"
        className="absolute inset-0 flex flex-col items-center justify-center gap-6 px-4 pt-[var(--chrome-top)] text-center md:px-6"
      >
        <p className="text-meta text-fg-muted">Something went wrong with this episode.</p>
        <div className="flex gap-2">
          <Button size="lg" onClick={tryAgain}>
            Try again
          </Button>
          <Button size="lg" variant="secondary" render={<Link href="/" />}>
            Go to Home
          </Button>
        </div>
      </main>
    </ChromeFrame>
  )
}

export default EpisodeError
