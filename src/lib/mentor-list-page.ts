import { type EpisodeListEntry, findChannel, formatListDate, groupByChannel, homeShelves } from "./channels"
import { type EpisodeCompletion, completionFor } from "./episode-completions"
import { type EpisodeProgress, listenState, remainingSeconds } from "./episode-progress"
import type { KnowledgeNote } from "./knowledge-note"
import { learnerDayKey } from "./learner-context"
import { type ListeningTotal, listenedText } from "./listening"
import type { ListView } from "./mentor-list-view"
import type { ListRequest, PageContent, PlainPage } from "./mentor-page-context"

export const SHELF_SIZE = 12

export interface ListedEpisode extends EpisodeListEntry {
  description?: string
}

export interface Listening {
  progress: readonly EpisodeProgress[]
  completions: readonly EpisodeCompletion[]
}

export interface ListPage {
  summary: string
  where: string
  data: Record<string, unknown>
}

type Request<K extends ListRequest["kind"]> = Omit<Extract<ListRequest, { kind: K }>, "kind">

const SHOW_LABEL = { all: "All", unfinished: "Unfinished", finished: "Finished" } as const

const minutes = (seconds: number | undefined) => (seconds === undefined ? null : Math.round(seconds / 60))

const minutesLeft = (episode: ListedEpisode, progress: EpisodeProgress | undefined) =>
  Math.max(
    1,
    Math.round(
      (remainingSeconds(progress) ?? Math.max(0, (episode.durationSeconds ?? 0) - (progress?.positionSeconds ?? 0))) /
        60,
    ),
  )

const listeningOf = (episode: ListedEpisode, listening: Listening) => {
  const progress = listening.progress.find(row => row.slug === episode.slug)
  const completion = completionFor(listening.completions, episode.slug)
  if (completion) return `finished on ${learnerDayKey(completion.finishedAt)}`
  if (listenState(progress, completion, true) !== "in-progress") return "not started"
  const left = minutesLeft(episode, progress)
  return `${left} minute${left === 1 ? "" : "s"} left`
}

const episodeRow = (episode: ListedEpisode, listening: Listening, { withChannel = true } = {}) => ({
  episode: episode.name,
  ...(withChannel ? { channel: episode.publisher ?? "" } : {}),
  published: formatListDate(episode.date),
  minutes: minutes(episode.durationSeconds),
  listening: listeningOf(episode, listening),
  description_start: episode.description ?? null,
})

const placeIn = (view: ListView, noun: string) => {
  if (view.total === 0) return `The list is empty.`
  if (view.keys.length === 0) return `None of the ${view.total} ${noun} in this list is on their screen.`
  return `The ${noun} on their screen and up to three either side: ${view.from + 1} to ${view.from + view.keys.length} of the ${view.total} in this list.`
}

const NOT_SHOWN =
  "The list has not shown on the page yet (still loading, or the server could not be reached), so what is in it is unknown."

const listed = <T>(view: ListView, key: string, rows: T[]) =>
  view.state === "loading" ? {} : { [key]: view.total === 0 ? "none" : rows }

export const homePage = (episodes: readonly ListedEpisode[], listening: Listening): ListPage => {
  const shelves = homeShelves([...episodes], listening.progress, SHELF_SIZE, listening.completions)
  const progressOf = (slug: string) => listening.progress.find(row => row.slug === slug)
  const continuing = shelves.continuing.map(episode => ({
    episode: episode.name,
    channel: episode.publisher ?? "",
    minutes_left: minutesLeft(episode, progressOf(episode.slug)),
    description_start: (episode as ListedEpisode).description ?? null,
  }))
  return {
    summary: "Home",
    where:
      "Home page, its three shelves in full, including cards scrolled out of view sideways. Continue: episodes they are partway through, most recently listened first. Episodes: other episodes they have not finished, newest first. Channels: every channel.",
    data: {
      continue: continuing.length > 0 ? continuing : "none",
      new_episodes: shelves.fresh.map(episode => ({
        episode: episode.name,
        channel: episode.publisher ?? "",
        minutes: minutes(episode.durationSeconds),
        description_start: (episode as ListedEpisode).description ?? null,
      })),
      channels: groupByChannel([...episodes]).map(channel => ({
        channel: channel.publisher,
        host: channel.host,
        episodes: channel.episodes.length,
      })),
    },
  }
}

export const episodesPage = (
  request: Request<"episodes">,
  episodes: readonly ListedEpisode[],
  listening: Listening,
): ListPage => {
  const label = SHOW_LABEL[request.show]
  const bySlug = new Map(episodes.map(episode => [episode.slug, episode]))
  const finished = request.show === "finished"
  const rows = request.list.keys.flatMap<Record<string, unknown>>(slug => {
    const episode = bySlug.get(slug)
    if (episode) return [episodeRow(episode, listening)]
    if (!finished || !completionFor(listening.completions, slug)) return []
    return [
      { episode: slug, not_in_library: true, listening: listeningOf({ slug, name: slug, imageURL: "" }, listening) },
    ]
  })
  return {
    summary: `Episodes, ${label}`,
    where: `Episodes page, filter ${label}. ${request.list.state === "loading" ? NOT_SHOWN : placeIn(request.list, "episodes")}`,
    data: listed(request.list, "episodes", rows),
  }
}

const channelRow = (channel: ReturnType<typeof groupByChannel>[number]) => ({
  channel: channel.publisher,
  host: channel.host,
  episodes: channel.episodes.length,
})

export const channelsPage = (request: Request<"channels">, episodes: readonly ListedEpisode[]): ListPage => {
  const channels = groupByChannel([...episodes])
  const rows = request.list.keys.flatMap(slug => {
    const channel = findChannel(channels, slug)
    return channel ? [channelRow(channel)] : []
  })
  return {
    summary: "Channels",
    where: `Channels page, every channel. ${placeIn(request.list, "channels")}`,
    data: listed(request.list, "channels", rows),
  }
}

export const channelPage = (
  request: Request<"channel">,
  episodes: readonly ListedEpisode[],
  listening: Listening,
): ListPage | null => {
  const channel = findChannel(groupByChannel([...episodes]), request.channelSlug)
  if (!channel) return null
  const own = new Map(channel.episodes.map(episode => [episode.slug, episode as ListedEpisode]))
  const rows = request.list.keys.flatMap(slug => {
    const episode = own.get(slug)
    return episode ? [episodeRow(episode, listening, { withChannel: false })] : []
  })
  return {
    summary: `Channel: ${channel.publisher}`,
    where: `One channel's page and its episodes, newest first. ${placeIn(request.list, "episodes")}`,
    data: { channel: channelRow(channel), ...listed(request.list, "episodes", rows) },
  }
}

export interface NotesListening {
  totals: readonly ListeningTotal[]
  completions: readonly EpisodeCompletion[]
}

export interface EpisodeNoteCount {
  slug: string
  count: number
}

const listenedOf = (slug: string, listening: NotesListening) =>
  listenedText({
    seconds: listening.totals.find(total => total.slug === slug)?.seconds,
    finished: completionFor(listening.completions, slug) !== undefined,
    reached: true,
  })

const notesEpisodeRow = (slug: string, count: number, nameOf: (slug: string) => string, listening: NotesListening) => ({
  episode: nameOf(slug),
  notes: count,
  listened: listenedOf(slug, listening),
})

const episodeNames = (episodes: readonly ListedEpisode[]) => {
  const names = new Map(episodes.map(episode => [episode.slug, episode.name]))
  return (slug: string) => names.get(slug) ?? slug
}

const LISTENED =
  "Listened is how long they have actually listened to it (replays count); Finished means they marked it finished."

export const notesPage = (
  request: Request<"notes">,
  counts: readonly EpisodeNoteCount[],
  episodes: readonly ListedEpisode[],
  listening: NotesListening,
): ListPage => {
  const countOf = new Map(counts.map(entry => [entry.slug, entry.count]))
  const nameOf = episodeNames(episodes)
  const rows = request.list.keys.flatMap(slug => {
    const count = countOf.get(slug)
    return count ? [notesEpisodeRow(slug, count, nameOf, listening)] : []
  })
  return {
    summary: "Notes",
    where: `Notes page: one row per episode they have written notes on (a note is consecutive caption lines and what they wrote about them), the episode noted most recently first. ${LISTENED} ${request.list.state === "loading" ? NOT_SHOWN : placeIn(request.list, "episodes")}`,
    data: listed(request.list, "episodes", rows),
  }
}

export const episodeNotesPage = (
  request: Request<"episode-notes">,
  notes: readonly KnowledgeNote[],
  count: number,
  episodes: readonly ListedEpisode[],
  listening: NotesListening,
): ListPage => {
  const nameOf = episodeNames(episodes)
  const byId = new Map(notes.filter(note => note.slug === request.slug).map(note => [note.id, note]))
  const rows = request.list.keys.flatMap(id => {
    const note = byId.get(id)
    if (!note) return []
    return [
      {
        lines: note.lines.map(line => ({ en: line.text, zh: line.zh })),
        their_note: note.body,
        noted_on: learnerDayKey(note.createdAt),
      },
    ]
  })
  return {
    summary: `Notes: ${nameOf(request.slug)}`,
    where: `One episode's notes page: its notes in the order they come in the episode, each consecutive caption lines and what they wrote about them. ${LISTENED} ${request.list.state === "loading" ? NOT_SHOWN : placeIn(request.list, "notes")}`,
    data: {
      episode: notesEpisodeRow(request.slug, count, nameOf, listening),
      ...listed(request.list, "notes", rows),
    },
  }
}

export const listContent = async (kind: PlainPage, read: () => Promise<ListPage | null>): Promise<PageContent> => {
  try {
    const list = await read()
    return list ? { kind, list } : { kind }
  } catch (error) {
    console.error("mentor chat list page:", error)
    return { kind }
  }
}
