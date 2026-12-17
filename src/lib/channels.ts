/**
 * Turning the flat episode list into channels, for the pages that render them.
 *
 * The assigning half — deciding what `channelSlug` a newly ingested episode gets — lives in
 * `scripts/lib/channel.mjs` and never runs here. Only ingest assigns; only the app groups.
 */
import { slugifyChannel } from "../../shared/channel.ts"
import { type EpisodeCompletion, completionFor, isoTime } from "./episode-completions"
import type { EpisodeProgress } from "./episode-progress"
import { resumePosition } from "./episode-progress"

export { blurPlaceholder } from "../../shared/cover-blur.ts"

/** One row of `public/podcast-folder/index.json`. */
export interface EpisodeListEntry {
  id?: number
  slug: string
  name: string
  imageURL: string
  date?: string
  durationSeconds?: number
  publisher?: string
  channelSlug?: string
  /**
   * The show's own artwork, written by `fetch-channel-art.mjs` and by ingest.
   *
   * Repeated on every episode of a channel, the same shape `publisher` and `channelSlug` already
   * have: the list is a flat array of episodes and a channel is derived from it, so anything that
   * describes the channel has to ride along on its episodes.
   */
  channelImageURL?: string
  channelHost?: string
  imageBlur?: string
  channelImageBlur?: string
}

export const toListEntry = ({
  id,
  slug,
  name,
  imageURL,
  date,
  durationSeconds,
  publisher,
  channelSlug,
  channelImageURL,
  channelHost,
  imageBlur,
  channelImageBlur,
}: EpisodeListEntry): EpisodeListEntry => ({
  id,
  slug,
  name,
  imageURL,
  date,
  durationSeconds,
  publisher,
  channelSlug,
  channelImageURL,
  channelHost,
  imageBlur,
  channelImageBlur,
})

export interface Channel {
  channelSlug: string
  publisher: string
  host: string
  /** The show's own artwork, or the newest episode's cover when it has none. */
  imageURL: string
  imageBlur?: string
  episodes: EpisodeListEntry[]
}

/**
 * The one sort key for the whole site: when the episode was added, newest first.
 *
 * **`id` is the anchor, not `date`.** `ingest.mjs` assigns `max(existing) + 1`, only ever appends,
 * and refuses a slug already in the list — so ascending `id` *is* insertion order, and it survives
 * the file being reformatted or hand-reordered in a way array position would not.
 *
 * The two anchors genuinely disagree on the shipped data: `on-point-on-brand` has the newest `date`
 * and `friendship-breakups` the newest `id`. Ordering by "what did I add last" is the question the
 * home page asks; a back-catalogue episode ingested today belongs at the top of that list even
 * though it was published in 2019. `date` stays in the data and is rendered as text only.
 *
 * `-Infinity` for a missing id, so a row that predates the field sinks rather than throwing.
 */
const addedAt = (entry: EpisodeListEntry | undefined): number =>
  typeof entry?.id === "number" && Number.isFinite(entry.id) ? entry.id : Number.NEGATIVE_INFINITY

/**
 * Episodes grouped by channel, most recently added first within each and between them.
 *
 * A channel sorts by its own newest episode, so ingesting into an old channel brings it back to the
 * front.
 */
export const groupByChannel = (list: EpisodeListEntry[] = []): Channel[] => {
  const groups = new Map<string, Channel>()

  for (const entry of list) {
    const key = entry.channelSlug || slugifyChannel(entry.publisher) || "unknown"
    if (!groups.has(key)) {
      groups.set(key, { channelSlug: key, publisher: entry.publisher ?? "", host: "", imageURL: "", episodes: [] })
    }
    groups.get(key)!.episodes.push(entry)
  }

  const channels = [...groups.values()]
  for (const channel of channels) {
    channel.episodes.sort((a, b) => addedAt(b) - addedAt(a))
    /*
     * The show's own artwork wins; borrowing an episode cover is the fallback, not the design.
     *
     * Borrowing was all there was until `channelImageURL` existed, and it is wrong whenever an
     * episode has art of its own: "Think Fast Talk Smart" rendered as that week's episode
     * illustration. The other two channels looked right only because their episode art happens to be
     * the show's — a coincidence that ends the first time one of them ships a custom cover.
     *
     * The fallback stays because a channel ingested before this, or one whose lookup failed, is
     * untreated rather than broken — the same way an episode with no index.zh.json is untranslated.
     */
    const art = channel.episodes.find(episode => episode.channelImageURL)
    channel.imageURL = art?.channelImageURL ?? channel.episodes[0]?.imageURL ?? ""
    channel.imageBlur = art ? art.channelImageBlur : channel.episodes[0]?.imageBlur
    channel.host = channel.episodes.find(episode => episode.channelHost)?.channelHost ?? ""
  }

  return channels.sort((a, b) => addedAt(b.episodes[0]) - addedAt(a.episodes[0]))
}

/** Every episode, most recently added first. What `/episodes` renders and what the home page's shelves draw from. */
export const byAddedDesc = (list: EpisodeListEntry[] = []): EpisodeListEntry[] =>
  [...list].sort((a, b) => addedAt(b) - addedAt(a))

export const findChannel = (channels: Channel[], channelSlug: string) =>
  channels.find(channel => channel.channelSlug === channelSlug)

const NEXT_UP_MIN_SECONDS = 120

export interface HomeShelves {
  continuing: EpisodeListEntry[]
  fresh: EpisodeListEntry[]
}

/**
 * The home page's two shelves, from one pass over the list. `continuing` holds episodes with a resume
 * position at least `minSeconds` in (the home page asks for any, the same ones whose pill draws a bar),
 * most recently listened first; `fresh` holds every other episode you have not marked finished, most
 * recently added first. An episode is in one shelf at most.
 *
 * **No `hasLoaded` parameter, deliberately.** An empty `progress` is the correct input for "we have
 * not asked yet" and for "you are signed out", and both should behave the same way: nothing is
 * continuing and nothing is filtered. Not knowing whether you finished an episode is not a reason to
 * hide it — showing it is an offer, not a claim, the same reasoning that makes `unknown` render as
 * `unplayed` on the pill.
 */
export const homeShelves = (
  list: EpisodeListEntry[] = [],
  progress: readonly EpisodeProgress[] = [],
  count: number,
  completions: readonly EpisodeCompletion[] = [],
  minSeconds = 0,
): HomeShelves => {
  const bySlug = new Map(progress.map(row => [row.slug, row]))
  const listening: { episode: EpisodeListEntry; listenedAt: number }[] = []
  const fresh: EpisodeListEntry[] = []

  for (const episode of byAddedDesc(list)) {
    const completion = completionFor(completions, episode.slug)
    if (completion) continue
    const row = bySlug.get(episode.slug)
    const position = resumePosition(row, completion)
    if (row && position !== null && position >= minSeconds) {
      listening.push({ episode, listenedAt: isoTime(row.updatedAt) })
    } else {
      fresh.push(episode)
    }
  }

  listening.sort((a, b) => b.listenedAt - a.listenedAt)
  return {
    continuing: listening.slice(0, count).map(item => item.episode),
    fresh: fresh.slice(0, count),
  }
}

export const halfHeard = (
  list: EpisodeListEntry[],
  progress: readonly EpisodeProgress[],
  completions: readonly EpisodeCompletion[],
): EpisodeListEntry | null => homeShelves(list, progress, 1, completions, NEXT_UP_MIN_SECONDS).continuing[0] ?? null

/**
 * `"10/29/2024"` → `"Oct 29, 2024"`, or null when the date is missing or not in the list's format.
 *
 * **The locale is pinned because these pages are prerendered.** `EpisodeRow` renders at build time
 * and again inside the client list on `/episodes`, so an unpinned formatter would bake in whatever
 * locale the build machine had and disagree with the browser — `29.10.2024` against `Oct 29, 2024`.
 *
 * **The parts are read out by hand rather than through `Date.parse`, and the reason is the input
 * shape, not the ambient zone.** `M/D/YYYY` parses to *local* midnight and formatting it locally
 * round-trips, so that case is stable on its own. An ISO-shaped `2024-10-29` is not: it parses as
 * UTC midnight and formats into the previous day anywhere west of Greenwich. Accepting only the
 * list's own format and rebuilding in UTC means neither shape can produce a date that shifts.
 *
 * Null rather than `"Invalid Date"`: the caller drops the segment instead of printing an error into
 * the layout. A row in some other format loses its date rather than silently gaining a wrong one.
 */
export const formatListDate = (date: string | undefined): string | null => {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date ?? "")
  if (!parts) return null

  const [, month, day, year] = parts.map(Number)
  // Out-of-range parts would roll over silently — 13/1/2024 becoming January 2025 is worse than
  // showing no date, because nothing downstream can tell it was invented.
  if (month < 1 || month > 12 || day < 1 || day > 31) return null

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(year, month - 1, day))
}
