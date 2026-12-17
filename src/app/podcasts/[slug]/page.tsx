import fs from "fs"
import type { Metadata } from "next"
import Image from "next/image"
import Papa from "papaparse"

import { cache } from "react"
import { preload } from "react-dom"

import { ChromeBar, ChromeFrame } from "@/components/ChromeFrame"
import PageHeader from "@/components/PageHeader"
import { isWordTimings, offsetsByRow } from "@/lib/caption-words"
import { type EpisodeListEntry, blurPlaceholder } from "@/lib/channels"
import { type TranscriptSegment } from "@/lib/sentence-audio"
import { PodcastStoreProvider } from "@/providers/podcast-store-provider"
import { transToSeconds } from "@/utils"

import { TRANSLATION_FILE } from "../../../../shared/language.ts"
import PodcastPlayer from "./_components/PodcastPlayer"

type Params = Promise<{ slug: string }>

const EPISODE_ROOT = "public/podcast-folder"

const HEADER_HEIGHT = 56
const TRANSPORT_HEIGHT = 112

const readEpisodeFile = (slug: string, file: string) => fs.promises.readFile(`${EPISODE_ROOT}/${slug}/${file}`, "utf-8")

const readIntro = cache(async (slug: string) => JSON.parse(await readEpisodeFile(slug, "index.json")))

const readList = cache(async (): Promise<EpisodeListEntry[]> =>
  JSON.parse(await fs.promises.readFile(`${EPISODE_ROOT}/index.json`, "utf-8")),
)

export const generateMetadata = async (props: { params: Params }): Promise<Metadata> => {
  const { slug } = await props.params
  return { title: (await readIntro(slug)).name }
}

/*
 * Prerender every episode at build time, reading its files from disk: a newly added episode appears
 * in production only after the next build, which every push to `main` starts.
 */
export async function generateStaticParams() {
  return (await readList()).map(({ slug }) => ({ slug }))
}

/*
 * A slug that is not in the list 404s instead of being rendered on demand. On demand it would call
 * readFile on a directory that does not exist and surface as a 500 — a broken page rather than a
 * missing one, for the same underlying fact.
 */
export const dynamicParams = false

const PodcastPage = async (props: { params: Params }) => {
  const { slug } = await props.params

  for (const endpoint of ["/api/progress", "/api/completions"]) {
    preload(endpoint, { as: "fetch", crossOrigin: "anonymous" })
  }

  const podcastIntro = await readIntro(slug)
  const listed = (await readList()).find(entry => entry.slug === slug)

  /*
   * Translations are optional. An episode with no index.zh.json is untranslated, not broken, so a
   * missing file must never take the page down — ENOENT lands in the catch and renders English-only.
   *
   * Keyed by the English sentence, so a line added or reworded since the last translate.mjs run
   * simply has no entry and renders English-only too.
   */
  const translations: Record<string, string> = await readEpisodeFile(slug, TRANSLATION_FILE)
    .then(text => JSON.parse(text)?.translations ?? {})
    .catch(() => ({}))

  const transcriptSegments = await readEpisodeFile(slug, "index.csv")
    .then(
      text =>
        Papa.parse(text, {
          header: true,
          delimiter: ";",
          transformHeader: header => {
            const headerMapping = {
              "Start Timestamp": "startTime",
              "End Timestamp": "endTime",
              Transcript: "text",
            }
            return headerMapping[header as any] || header
          },
        }).data as TranscriptSegment[],
    )
    // Drop rows missing timestamps: a trailing newline in the CSV is parsed as an empty row,
    // which makes transToSeconds(undefined) throw at the end of playback
    .then(segments => segments.filter(s => s?.startTime && s?.endTime))
    .then(segments => segments.map(s => ({ ...s, zh: translations[s.text] })))

  // - Prefer the feed duration: captions usually end before the audio does, so the last endTime is short
  // - Do not assert `at(-1) as TranscriptSegment`. The filter above can empty the array, and the
  //   assertion erases that possibility from the type system, throwing at runtime on .endTime
  const lastSegment = transcriptSegments.at(-1)
  const duration = podcastIntro.durationSeconds ?? (lastSegment ? transToSeconds(lastSegment.endTime) : 0)

  // An absolute URL into R2, handed straight to <audio src>. The pre-migration fallback to
  // `/podcast-folder/<slug>/index.mp3` is gone: every episode has carried audioURL since the R2
  // migration, and that path is gitignored, so the one line did not degrade gracefully — it turned a
  // missing field into a 404 that reads like a CDN problem.
  const audioSource = podcastIntro.audioURL

  const wordTimings = await readEpisodeFile(slug, "index.words.json")
    .then(text => JSON.parse(text))
    .then(data => (isWordTimings(data) ? data : null))
    .catch(() => null)
  const hasWordTimings = wordTimings !== null
  const firstLineOffsets = hasWordTimings ? (offsetsByRow(wordTimings, transcriptSegments)[0] ?? null) : null
  if (hasWordTimings) preload(`/podcast-folder/${slug}/index.words.json`, { as: "fetch", crossOrigin: "anonymous" })

  return (
    <ChromeFrame
      initial={{ top: HEADER_HEIGHT, bottom: TRANSPORT_HEIGHT }}
      className="fixed inset-0 flex flex-col bg-page-gradient bg-page mentor-anim:transition-[right] mentor-anim:duration-450 mentor-anim:ease-drawer wide:mentor-open:right-(--mentor-w)"
    >
      <ChromeBar edge="top">
        <PageHeader
          size="body"
          title={podcastIntro.name}
          back={{ href: "/", label: "Back" }}
          leading={
            <Image
              src={podcastIntro.imageURL}
              placeholder={blurPlaceholder(listed?.imageBlur)}
              alt=""
              width={36}
              height={36}
              quality={90}
              loading="eager"
              className="size-8 shrink-0 rounded-cover object-cover md:size-9"
            />
          }
        ></PageHeader>
      </ChromeBar>
      <div className="flex min-h-0 flex-1 flex-col">
        {/*
         * One store per episode, and the key is what makes that true.
         *
         * The provider used to sit in the root layout, which never unmounts on a client-side
         * navigation — so every field survived leaving the page. `progress` was the visible one:
         * a second visit showed the previous position on the slider while a fresh <audio> sat at
         * zero. `lineIndex`, `selectionDraft` and `expandedSentences` carried over silently.
         *
         * Mounting it here is most of the fix; today both ways into an episode change route, so
         * the provider unmounts. The key covers the case that does not exist yet: App Router
         * reconciles a page across two values of the same dynamic param by type, and state would
         * survive an episode → episode link.
         */}
        <PodcastStoreProvider key={slug} slug={slug} transcriptSegments={transcriptSegments}>
          <PodcastPlayer
            name={podcastIntro.name}
            slug={slug}
            audioSource={audioSource}
            duration={duration}
            transcriptSegments={transcriptSegments}
            hasWordTimings={hasWordTimings}
            firstLineOffsets={firstLineOffsets}
          ></PodcastPlayer>
        </PodcastStoreProvider>
      </div>
    </ChromeFrame>
  )
}

export default PodcastPage
