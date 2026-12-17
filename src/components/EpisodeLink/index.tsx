"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { type ComponentProps, type MouseEvent, useEffect } from "react"

import EpisodeSkeleton from "@/components/EpisodeSkeleton"
import { settleEpisodeNavigation, startEpisodeNavigation, useEpisodeNavigation } from "@/stores/episode-navigation"
import { checkNetwork, markOffline, useNotices } from "@/stores/notices"

const GIVE_UP_MS = 10_000

const swallow = (event: MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

export const PendingEpisode = () => {
  const pending = useEpisodeNavigation(state => state.pending)
  const pathname = usePathname()

  useEffect(() => {
    settleEpisodeNavigation(pathname)
  }, [pathname])

  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => useEpisodeNavigation.setState({ pending: false }), GIVE_UP_MS)
    return () => window.clearTimeout(timer)
  }, [pending])

  if (!pending) return null
  return (
    <div
      aria-hidden="true"
      onClick={swallow}
      className="fixed inset-0 transition-opacity delay-100 duration-150 starting:opacity-0"
    >
      <div inert>
        <EpisodeSkeleton></EpisodeSkeleton>
      </div>
    </div>
  )
}

type EpisodeLinkProps = Omit<ComponentProps<typeof Link>, "prefetch" | "href"> & { href: string; prefetch?: boolean }

const EpisodeLink = ({ href, prefetch = false, onNavigate, children, ...props }: EpisodeLinkProps) => (
  <Link
    href={href}
    prefetch={prefetch ? null : false}
    onNavigate={event => {
      if (!navigator.onLine) {
        event.preventDefault()
        markOffline()
        return
      }
      if (useNotices.getState().offline) {
        event.preventDefault()
        void checkNetwork()
        return
      }
      onNavigate?.(event)
      startEpisodeNavigation(href)
    }}
    {...props}
  >
    {children}
  </Link>
)

export default EpisodeLink
