/**
 * The three files needed to play one sentence of an episode, fetched on the client and kept.
 *
 * Records is prerendered and cannot know which episodes it will need — the units arrive after
 * mount, from the server. So this reads the same static files the CDN already serves, the way
 * `PodcastRollingCaptions` reads `index.words.json`: after mount, cached, and silent on failure.
 *
 * What each one is for:
 *
 * | file | why |
 * |---|---|
 * | `index.json` | `audioURL` — an absolute R2 URL, the only place it exists. The list JSON has no audio |
 * | `index.csv` | the sentence's own start and end. A unit stores text, never a timestamp |
 * | `index.words.json` | word offsets for the sweep. **Optional** — without it a sentence still plays |
 *
 * **Nothing here throws and nothing here writes.** In particular it must never touch
 * `episode-progress-sync`: `/api/progress` is last-write-wins with no merge, so writing this
 * sentence's timestamp would overwrite where the reader actually got to in the episode, and the
 * home page's bars — drawn from the same module-level cache — would jump to match.
 */
import Papa from "papaparse"

import { type WordTimings, isWordTimings, offsetsByRow } from "./caption-words"
import type { SentenceRow } from "./sentence-audio"

export interface EpisodeAssets {
  /** Absolute, into R2. Handed straight to `<audio src>`, exactly as the episode page does. */
  audioURL: string
  rows: SentenceRow[]
  /** Per row of `rows`: milliseconds from that row's start, or null. All null when the episode has no file. */
  offsets: (number[] | null)[]
}

const HEADERS: Record<string, string> = {
  "Start Timestamp": "startTime",
  "End Timestamp": "endTime",
  Transcript: "text",
}

const episodeRoot = (slug: string) => `/podcast-folder/${encodeURIComponent(slug)}`

/** null rather than a rejection, so every caller can treat "no answer" as one case. */
const fetchText = async (url: string): Promise<string | null> => {
  try {
    const response = await fetch(url)
    return response.ok ? await response.text() : null
  } catch {
    return null
  }
}

export const parseSentenceRows = (csv: string): SentenceRow[] =>
  (
    Papa.parse(csv, {
      header: true,
      delimiter: ";",
      transformHeader: header => HEADERS[header] ?? header,
    }).data as SentenceRow[]
  )
    // The CSV has no trailing newline by contract, but a row without timestamps would still reach
    // transToSeconds as undefined and throw there. Same filter the episode page applies.
    .filter(row => row?.startTime && row?.endTime)

export const fetchEpisodeRows = async (slug: string): Promise<SentenceRow[]> => {
  const csv = await fetchText(`${episodeRoot(slug)}/index.csv`)
  const rows = csv ? parseSentenceRows(csv) : []
  if (rows.length === 0) throw new Error(`no captions for ${slug}`)
  return rows
}

const fetchAssets = async (slug: string): Promise<EpisodeAssets | null> => {
  const root = episodeRoot(slug)

  const [meta, csv, wordsText] = await Promise.all([
    fetchText(`${root}/index.json`),
    fetchText(`${root}/index.csv`),
    fetchText(`${root}/index.words.json`),
  ])

  if (!meta || !csv) return null

  let audioURL: unknown
  try {
    audioURL = JSON.parse(meta)?.audioURL
  } catch {
    return null
  }
  // No fallback to /podcast-folder/<slug>/index.mp3 — that path is gitignored and is not deployed,
  // so the fallback would turn a missing field into a 404 that reads like a CDN fault.
  if (typeof audioURL !== "string" || !audioURL) return null

  const rows = parseSentenceRows(csv)
  if (rows.length === 0) return null

  // Word times are the one optional third. A sentence with no entry, or a whole episode with no
  // file, plays without the sweep rather than not playing.
  let timings: WordTimings | null = null
  if (wordsText) {
    try {
      const parsed: unknown = JSON.parse(wordsText)
      if (isWordTimings(parsed)) timings = parsed
    } catch {
      /* keep null */
    }
  }

  return { audioURL, rows, offsets: offsetsByRow(timings, rows) }
}

/**
 * The in-flight promise per slug, so several cards from one episode cost one fetch.
 *
 * The same shape `pullProgress` uses, and for the same measured reason: a card cannot tell whether
 * a sibling has already started, so without this every card mounting in one commit fires its own
 * request.
 */
const inFlight = new Map<string, Promise<EpisodeAssets | null>>()

export const loadEpisodeAssets = (slug: string): Promise<EpisodeAssets | null> => {
  const existing = inFlight.get(slug)
  if (existing) return existing

  const pending = fetchAssets(slug).then(assets => {
    // A success is kept forever — these files are static and the CDN is caching them anyway. A
    // failure is dropped, so pressing play again retries rather than repeating an old "no".
    if (!assets) inFlight.delete(slug)
    return assets
  })

  inFlight.set(slug, pending)
  return pending
}
