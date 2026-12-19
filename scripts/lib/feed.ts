/**
 * Apple Podcasts / iTunes lookup / RSS feed parsing. Shared by ingest.ts and retrim.ts.
 *
 * - Apple hosts no content; it is only an RSS directory. `id<N>` is the show ID, `?i=<N>` the episode trackId.
 * - This module does network reads and string parsing only, and always throws on failure —
 *   the caller decides how to report and exit.
 */

const UA = { "user-agent": "voxbatim-ingest" }

export async function getJson(url) {
  const res = await fetch(url, { headers: UA })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`)
  return res.json()
}

export async function getText(url) {
  const res = await fetch(url, { headers: UA, redirect: "follow" })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`)
  return res.text()
}

export const decodeEntities = s =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&")

export const stripHtml = s =>
  decodeEntities(s.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim()

export function attrsOf(tag: string) {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = decodeEntities(m[2])
  return out
}

export function parseAppleUrl(raw) {
  const showId = raw.match(/\/id(\d+)/)?.[1]
  const trackId = raw.match(/[?&]i=(\d+)/)?.[1]
  if (!showId) throw new Error(`No show ID (/id<N>) found in the link: ${raw}`)
  if (!trackId)
    throw new Error("No episode ID (?i=<N>) in the link. Use an Apple Podcasts episode URL, not the show page.")
  return { showId, trackId }
}

export const episodeInList = (list, trackId) =>
  list.find(entry => entry.url?.match(/[?&]i=(\d+)/)?.[1] === String(trackId)) ?? null

export async function lookupShow(showId) {
  const d = await getJson(`https://itunes.apple.com/lookup?id=${showId}`)
  const show = d.results?.find(r => r.wrapperType === "track" || r.feedUrl)
  if (!show?.feedUrl) throw new Error(`No feedUrl found for show ${showId}`)
  return show
}

/**
 * - Looking up an episode ID directly returns nothing (measured resultCount: 0), so the show's
 *   episode list has to be fetched and matched on trackId
 * - That endpoint only returns the most recent 200 episodes. **Outside that window this returns null
 *   and there is no way on from here** — see `episodeOutOfWindow`.
 */
export async function lookupEpisode(showId, trackId) {
  const d = await getJson(`https://itunes.apple.com/lookup?id=${showId}&entity=podcastEpisode&limit=200`)
  const eps = d.results?.filter(r => r.wrapperType === "podcastEpisode") ?? []
  return eps.find(r => String(r.trackId) === trackId) ?? null
}

/**
 * What a caller should say when `lookupEpisode` returns null.
 *
 * There used to be a "fall back to matching the feed by title" branch here, and it could never have
 * run: the title it matched on came from `ep.trackName`, and `ep` is null in exactly the case the
 * fallback existed for. Both call sites passed `null` and got `null` back, then reported "neither
 * guid nor title matched" — true, and misleading, because neither was ever *tried*. It sent the
 * reader to look at the feed, where nothing was wrong.
 *
 * A real fallback needs a title from somewhere that is not the failed lookup — the human reading the
 * Apple page has one, so a `--title` flag would do it. Until something asks for that, saying so
 * plainly beats a branch that only ever produces a confusing death.
 */
export const episodeOutOfWindow = trackId =>
  `Episode ${trackId} is outside the most recent 200 the iTunes lookup returns, so its feed guid is unknown ` +
  `and the feed item cannot be identified. This script cannot add an episode that old.`

/**
 * The feed `<item>` whose `<guid>` element holds `guid`, or null.
 *
 * Scoped to the element rather than searched across the whole item, because since the title fallback
 * was removed this is the *only* matcher. A bare `includes` over the item's XML also matches a guid
 * that happens to appear inside another episode's `<link>` or description, and there is nothing left
 * to catch that — it would ingest the wrong episode under the right slug.
 *
 * **CDATA has to be stripped, and forgetting it is not a theoretical failure.** The first real feed
 * this was tried against wraps every guid — `<guid isPermaLink="false"><![CDATA[2dbd…]]></guid>` —
 * so the strict comparison found nothing on an episode the loose `includes` had always matched. The
 * lesson is not "be loose": it is that scoping to the element means parsing the element properly.
 */
export function findItemByGuid(feedXml, guid) {
  if (!guid) return null
  const contentOf = item =>
    (item.match(/<guid\b[^>]*>([\s\S]*?)<\/guid>/)?.[1] ?? "").replace(/<!\[CDATA\[|\]\]>/g, "").trim()
  return itemsOf(feedXml).find(it => contentOf(it) === guid) ?? null
}

const itemsOf = feedXml =>
  feedXml
    .split(/<item[\s>]/)
    .slice(1)
    .map(s => s.split("</item>")[0])

/** An enclosure URL reduced to what identifies the file: no query string, no fragment. */
const audioPathOf = url => (url ? decodeEntities(url).split(/[?#]/)[0] : null)

/**
 * The feed `<item>` whose `<enclosure url>` names the same audio file as `audioURL`, or null.
 *
 * The fallback for `findItemByGuid`, and it exists because **a guid drifts and an audio URL cannot**.
 * Apple keeps its own copy of each guid, taken whenever it last read the feed; nothing tells it when
 * the publisher rewrites them, and nothing breaks for the publisher when they do. Measured against
 * No Stupid Questions on 2026-09-11: **43 of the 200 episodes iTunes returns still carry a guid the
 * feed knows, and 200 of 200 match by enclosure URL.** Simplecast had rewritten the rest. The audio
 * URL survives because changing it stops every existing listener downloading the episode.
 *
 * **This is not the title fallback coming back.** That one was ambiguous by nature, and this very
 * feed shows why: it carries two items called "88. Is Self-Improvement Too Selfish?", a 2022 airing
 * and a 2026 re-release with different audio. A URL names one file.
 *
 * **A non-unique path returns null rather than the first hit.** Dropping the query string is what
 * makes an ad-tracking parameter harmless, and it is also the one way this matcher could go from
 * "did not find it" to "found the wrong episode" — the failure `findItemByGuid` scopes to the `<guid>`
 * element to avoid. Refusing an ambiguous match costs a clear error; guessing costs a wrong episode
 * ingested under the right slug, which nothing downstream can detect.
 */
export function findItemByAudioURL(feedXml, audioURL) {
  const wanted = audioPathOf(audioURL)
  if (!wanted) return null
  const hits = itemsOf(feedXml).filter(
    it => audioPathOf(attrsOf(it.match(/<enclosure\b[^>]*>/)?.[0] ?? "").url) === wanted,
  )
  return hits.length === 1 ? hits[0] : null
}

/** The feed `<item>` for an iTunes episode: by guid, then by the audio it points at. */
export const findItem = (feedXml: string, { guid, audioURL }: { guid?: string; audioURL?: string } = {}) =>
  findItemByGuid(feedXml, guid) ?? findItemByAudioURL(feedXml, audioURL)

/** What a caller should say when `findItem` returns null. */
export const episodeNotInFeed = (trackId, guid) =>
  `Episode ${trackId} matches no item in the feed: guid ${guid} is not there, and neither is the audio ` +
  `URL iTunes gives for it. The feed may have dropped the episode, or two items may share its audio path.`

export function extractFromItem(item: string) {
  const enclosure = item.match(/<enclosure\b[^>]*>/)?.[0]
  const audioURL = enclosure ? attrsOf(enclosure).url : null

  // podcast:transcript — prefer text/vtt, then srt
  const transcripts = [...item.matchAll(/<podcast:transcript\b[^>]*>/g)].map(m => attrsOf(m[0]))
  const pick =
    transcripts.find(t => /vtt/i.test(t.type ?? "")) ??
    transcripts.find(t => /srt|subrip/i.test(t.type ?? "")) ??
    transcripts[0]

  const rawDesc =
    item.match(/<itunes:summary>([\s\S]*?)<\/itunes:summary>/)?.[1] ??
    item.match(/<description>([\s\S]*?)<\/description>/)?.[1] ??
    ""
  return {
    audioURL,
    transcript: pick ?? null,
    transcriptCount: transcripts.length,
    description: stripHtml(rawDesc.replace(/<!\[CDATA\[|\]\]>/g, "")),
  }
}

/**
 * Apple episode link → { show, ep, item, info }. Throws when the episode cannot be found.
 *
 * `retrim.ts` calls this for an episode that was ingested successfully once, which does **not** make
 * the lookup safe: the 200-episode window moves, so a show that publishes weekly carries an episode
 * out of it in about four years, and a daily one in seven months. The failure then is this throw, not
 * anything about the trim.
 */
export async function resolveEpisode(appleUrl: string) {
  const { showId, trackId } = parseAppleUrl(appleUrl)
  const show = await lookupShow(showId)
  const ep = await lookupEpisode(showId, trackId)
  if (!ep) throw new Error(episodeOutOfWindow(trackId))
  const feedXml = await getText(show.feedUrl)
  const item = findItem(feedXml, { guid: ep.episodeGuid, audioURL: ep.episodeUrl })
  if (!item) throw new Error(episodeNotInFeed(trackId, ep.episodeGuid))
  return { showId, trackId, show, ep, item, info: extractFromItem(item) }
}
