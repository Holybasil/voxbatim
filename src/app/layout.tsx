import fs from "fs"
import { LucideProvider } from "lucide-react"
import type { Metadata } from "next"
import { NuqsAdapter } from "nuqs/adapters/next/app"

import { NoticeBoundary } from "@/components/Boundary"
import ChineseFont from "@/components/ChineseFont"
import DevLanMark from "@/components/DevLanMark"
import { PendingEpisode } from "@/components/EpisodeLink"
import { EpisodesProvider } from "@/components/EpisodesProvider"
import MentorPanel from "@/components/MentorPanel"
import Notices from "@/components/Notices"
import PushSync from "@/components/PushSync"
import type { EpisodeListEntry } from "@/lib/channels"
import { num, sans } from "@/lib/fonts"
import MotionProvider from "@/providers/motion-provider"
import QueryProvider from "@/providers/query-provider"

import "./globals.css"

const DESCRIPTION = "Podcasts read line by line — rolling captions you can click, translate and save."

export const metadata: Metadata = {
  title: { default: "Voxbatim", template: "%s · Voxbatim" },
  description: DESCRIPTION,
  formatDetection: { telephone: false },
  openGraph: {
    title: "Voxbatim",
    description: DESCRIPTION,
    type: "website",
  },
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const list: EpisodeListEntry[] = JSON.parse(await fs.promises.readFile("public/podcast-folder/index.json", "utf-8"))
  const episodes = list.map(({ id, slug, name, imageURL, imageBlur, publisher, durationSeconds }) => ({
    id,
    slug,
    name,
    imageURL,
    imageBlur,
    publisher,
    durationSeconds,
  }))
  return (
    <html lang="en" className={`${sans.variable} ${num.variable}`} suppressHydrationWarning>
      <head>
        <meta name="apple-mobile-web-app-title" content="Voxbatim" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
      </head>
      {/*
        No podcast store provider here, and that is the fix rather than an omission.
        A root layout never unmounts on a client-side navigation, so a provider mounted here holds
        one store per browser tab. Its only three consumers live under the episode page; the
        provider belongs there, keyed by slug.
      */}
      <body>
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-top-band h-3 bg-page bg-clip-text"
        ></div>
        <LucideProvider strokeWidth={1.5}>
          <QueryProvider>
            <MotionProvider>
              <NuqsAdapter>
                <EpisodesProvider episodes={episodes}>
                  {children}
                  <PendingEpisode></PendingEpisode>
                  <NoticeBoundary message="Mentor couldn’t load.">
                    <MentorPanel></MentorPanel>
                  </NoticeBoundary>
                  <Notices></Notices>
                  <PushSync></PushSync>
                </EpisodesProvider>
              </NuqsAdapter>
            </MotionProvider>
          </QueryProvider>
        </LucideProvider>
        <DevLanMark></DevLanMark>
        <ChineseFont />
      </body>
    </html>
  )
}
