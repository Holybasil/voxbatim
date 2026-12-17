/**
 * Everything between the player and `/api/progress`.
 *
 * **Nothing here throws, and nothing here is awaited by anything that matters.** A failed read means
 * an episode starts at zero; a failed write means one scrub next time. Playback, captions and
 * translations must be untouched by every one of these paths, including the ones that 401 because
 * nobody has signed in on this device.
 *
 * Deliberately quieter than `units-sync.ts`. That module reports `signed-out` and `unreachable` to
 * the reader because a lost save is lost work. Here the outcome is swallowed on purpose: a toast
 * saying "could not save your position" would be noise for something nobody asked for.
 */
import { queryOptions } from "@tanstack/react-query"

import { PROGRESS_KEY } from "./account-keys"
import {
  type EpisodeProgress,
  type ProgressDraft,
  type PutBack,
  isEpisodeProgress,
  mergePulledProgress,
  settlePutBacks,
  withPutBacks,
} from "./episode-progress"
import { type Pull, changeRows, fetchFresh, json, knownSignedOut, pullRows, pullViewNow, usePullView } from "./pull"
import { answeredThisVisit, getQueryClient } from "./query-client"

const ENDPOINT = "/api/progress"

/**
 * Slugs this tab has written since the outstanding pull began.
 *
 * A pull started before a write must not land afterwards and roll it back — see
 * `mergePulledProgress`, which is where that decision is made and tested.
 */
let writtenSincePull = new Set<string>()

const inFlight = new Map<string, number>()

const PUT_BACKS_KEY = "voxbatim:put-backs"

const isPutBack = (value: unknown): value is PutBack =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as PutBack).slug === "string" &&
  typeof (value as PutBack).at === "number"

const readPutBacks = (): PutBack[] => {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(PUT_BACKS_KEY) ?? "[]")
    return Array.isArray(stored) ? stored.filter(isPutBack) : []
  } catch {
    return []
  }
}

const writePutBacks = (marks: readonly PutBack[]) => {
  try {
    if (marks.length === 0) window.localStorage.removeItem(PUT_BACKS_KEY)
    else window.localStorage.setItem(PUT_BACKS_KEY, JSON.stringify(marks))
  } catch {}
}

export const forgetPutBacks = () => writePutBacks([])

const forgetPutBack = (slug: string) => {
  const marks = readPutBacks()
  if (marks.some(mark => mark.slug === slug)) writePutBacks(marks.filter(mark => mark.slug !== slug))
}

export const restorePutBacks = <
  T extends { clientState: { queries: readonly { queryKey: readonly unknown[]; state: { data?: unknown } }[] } },
>(
  client: T,
): T => {
  const marks = readPutBacks()
  if (marks.length === 0) return client
  const now = Date.now()
  return {
    ...client,
    clientState: {
      ...client.clientState,
      queries: client.clientState.queries.map(query => {
        const data = query.state.data as Pull<EpisodeProgress> | undefined
        if (query.queryKey[0] !== PROGRESS_KEY[0] || !Array.isArray(data?.rows)) return query
        return { ...query, state: { ...query.state, data: { ...data, rows: withPutBacks(data.rows, marks, now) } } }
      }),
    },
  }
}

export const progressQuery = queryOptions<Pull<EpisodeProgress>>({
  queryKey: PROGRESS_KEY,
  queryFn: async () => {
    writtenSincePull = new Set(inFlight.keys())
    const pulled = await pullRows(ENDPOINT, "progress", isEpisodeProgress)
    if (pulled.reach !== "ok") return pulled
    const local = getQueryClient().getQueryData<Pull<EpisodeProgress>>(PROGRESS_KEY)?.rows ?? []
    const now = Date.now()
    const marks = settlePutBacks(readPutBacks(), pulled.rows, now)
    writePutBacks(marks)
    return { reach: "ok", rows: withPutBacks(mergePulledProgress(pulled.rows, local, writtenSincePull), marks, now) }
  },
  refetchOnMount: query => !answeredThisVisit(query.state),
})

export const useProgress = () => usePullView(progressQuery)

export const progressFor = (slug: string) =>
  getQueryClient()
    .getQueryData<Pull<EpisodeProgress>>(PROGRESS_KEY)
    ?.rows.find(row => row.slug === slug)

/** Whether a pull has answered this visit, so a card can tell "no progress" from "have not asked yet". */
export const hasLoadedProgress = () => pullViewNow(getQueryClient(), PROGRESS_KEY).reach !== null

export const progressView = () => pullViewNow<EpisodeProgress>(getQueryClient(), PROGRESS_KEY)

/**
 * Load every stored position. Safe to call on every mount, and safe to ignore the result.
 *
 * Concurrent callers share one request: the query client runs one fetch per key at a time, which is
 * what keeps a list where every card carries a pill at one request per page.
 */
export const pullProgress = (): Promise<void> =>
  fetchFresh(getQueryClient(), progressQuery).then(
    () => undefined,
    () => undefined,
  )

/**
 * Store one position.
 *
 * `keepalive` so the write survives the page being closed or backgrounded — the moment it matters
 * most and the one a plain fetch loses. It is capped at 64KB by the spec, which this body is nowhere
 * near.
 *
 * The local cache is updated first and unconditionally. This is the one place an optimistic write is
 * right: the value is not authored, the server cannot disagree in any way the reader would care
 * about, and the alternative is a progress bar that lags a page navigation.
 */
export const saveProgress = async (draft: ProgressDraft): Promise<void> => {
  if (knownSignedOut()) return
  const optimistic: EpisodeProgress = {
    slug: draft.slug,
    positionSeconds: draft.positionSeconds,
    durationSeconds: draft.durationSeconds,
    updatedAt: new Date().toISOString(),
  }
  // Recorded before the write, so a pull that resolves between the two still sees it.
  writtenSincePull.add(draft.slug)
  inFlight.set(draft.slug, (inFlight.get(draft.slug) ?? 0) + 1)
  forgetPutBack(draft.slug)
  changeRows<EpisodeProgress>(
    getQueryClient(),
    PROGRESS_KEY,
    rows => [optimistic, ...rows.filter(row => row.slug !== draft.slug)],
    { unconfirmed: false },
  )

  try {
    await fetch(ENDPOINT, { ...json("POST", draft), keepalive: true })
  } catch {
    // Signed out, offline, storage down. The cache keeps the value for this visit and that is all
    // this feature ever promised.
  } finally {
    const left = (inFlight.get(draft.slug) ?? 1) - 1
    if (left > 0) inFlight.set(draft.slug, left)
    else inFlight.delete(draft.slug)
  }
}

export const markUnplayed = (slug: string, listDuration: number | undefined): Promise<void> => {
  const write = saveProgress({
    slug,
    positionSeconds: 0,
    durationSeconds: progressFor(slug)?.durationSeconds ?? listDuration ?? null,
  })
  writePutBacks([...readPutBacks().filter(mark => mark.slug !== slug), { slug, at: Date.now() }])
  return write
}
