const TRACK_ID = /[?&]i=(\d+)/
const SHOW_ID = /\/id(\d+)/
const DAY_MS = 86_400_000

interface CandidateShow {
  id: number | string
  name: string
  core?: boolean
}

type LibraryEntry = { id: number; url?: string }

export function libraryIndex(list: LibraryEntry[]) {
  const trackIds = new Set<string>()
  let latest: LibraryEntry | null = null
  for (const entry of list) {
    const trackId = entry.url?.match(TRACK_ID)?.[1]
    if (trackId) trackIds.add(trackId)
    if (latest === null || entry.id > latest.id) latest = entry
  }
  return { trackIds, latestShowId: latest?.url?.match(SHOW_ID)?.[1] ?? null }
}

export function staleOffers(nights: { offered: string[]; selected?: string | null }[], limit = 3) {
  const counts = new Map<string, number>()
  for (const { offered, selected } of nights) {
    for (const id of new Set(offered)) {
      if (id !== selected) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
  }
  return new Set([...counts].filter(([, n]) => n >= limit).map(([id]) => id))
}

export function cleanTrackUrl(raw: string) {
  const url = new URL(raw)
  const trackId = url.searchParams.get("i")
  url.search = trackId ? `?i=${trackId}` : ""
  return url.toString()
}

export function pickCandidates(
  episodes,
  {
    library,
    shows,
    now,
    declined = new Set(),
    days = 60,
    minMinutes = 20,
    maxMinutes = 120,
  }: {
    library: ReturnType<typeof libraryIndex>
    shows: CandidateShow[]
    now: number
    declined?: Set<string>
    days?: number
    minMinutes?: number
    maxMinutes?: number
  },
) {
  const showsById = new Map(shows.map((show): [string, CandidateShow] => [String(show.id), show]))
  return episodes
    .filter(e => e.wrapperType === "podcastEpisode" && e.trackId && e.trackViewUrl)
    .map(e => {
      const showId = String(e.collectionId)
      const show = showsById.get(showId)
      const minutes = Math.round((e.trackTimeMillis ?? 0) / 60_000)
      return {
        showId,
        show: show?.name ?? e.collectionName,
        trackId: String(e.trackId),
        title: e.trackName,
        released: e.releaseDate,
        minutes,
        core: Boolean(show?.core),
        url: cleanTrackUrl(e.trackViewUrl),
        description: (e.description ?? e.shortDescription ?? "").replace(/\s+/g, " ").trim(),
      }
    })
    .filter(c => !library.trackIds.has(c.trackId))
    .filter(c => !declined.has(c.trackId))
    .filter(c => c.showId !== library.latestShowId)
    .filter(c => now - Date.parse(c.released) <= days * DAY_MS)
    .filter(c => c.minutes >= minMinutes && c.minutes <= maxMinutes)
    .sort((a, b) => Date.parse(b.released) - Date.parse(a.released))
}
