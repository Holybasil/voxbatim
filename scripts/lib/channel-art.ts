/**
 * A channel's own artwork: where it lives and how it is fetched.
 *
 * Shared by `ingest.ts` and `fetch-channel-art.ts` so the path convention exists in one place.
 * Two copies of `/channel-art/<slug>.jpg` would be two chances to disagree, and the symptom of a
 * disagreement is a broken image rather than an error.
 *
 * **Not under `public/podcast-folder/`.** Everything directly inside that directory is read as an
 * episode by `episode-data.test.ts`, which then looks for an `index.csv` that a channel does not
 * have. A channel is not an episode and does not live among them.
 *
 * The artwork itself comes from the iTunes show lookup, which `ingest.ts` already performs and
 * whose `artworkUrl600` it previously discarded — `sourceImageURL` prefers the *episode's* art, and
 * for a show that illustrates each episode separately those are two different pictures.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { fetchCover } from "./cover-art.ts"
import { lookupShow, parseAppleUrl } from "./feed.ts"

export const CHANNEL_ART_ROOT = "public/channel-art"

/** Where the file goes on disk. */
export const channelArtPath = (channelSlug: string) => join(CHANNEL_ART_ROOT, `${channelSlug}.jpg`)

/** What `channelImageURL` holds: a relative path into `public/`, like every other cover here. */
export const channelArtURL = (channelSlug: string) => `/channel-art/${channelSlug}.jpg`

/**
 * Download one channel's artwork, at the same 600px the episode covers use.
 *
 * Throws rather than returning a partial result: the caller decides whether a missing channel
 * picture is fatal, and in both current callers it is not — `groupByChannel` falls back to borrowing
 * an episode cover, which is where every channel was before this existed.
 *
 * @param appleUrl any episode of the channel, for its `/id<showId>`
 */
export async function fetchChannelArt(channelSlug: string, appleUrl: string) {
  const { showId } = parseAppleUrl(appleUrl)
  const show = await lookupShow(showId)
  if (!show.artworkUrl600) throw new Error(`the show lookup returned no artworkUrl600 for ${channelSlug}`)

  const { bytes } = await fetchCover(show.artworkUrl600)
  mkdirSync(CHANNEL_ART_ROOT, { recursive: true })
  writeFileSync(channelArtPath(channelSlug), bytes)

  return {
    imageURL: channelArtURL(channelSlug),
    size: bytes.length,
    collectionName: show.collectionName,
    host: show.artistName ?? "",
  }
}

export const lookupChannelHost = async (appleUrl: string) =>
  (await lookupShow(parseAppleUrl(appleUrl).showId)).artistName ?? ""
