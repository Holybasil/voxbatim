import { mutationOptions, queryOptions, useMutation } from "@tanstack/react-query"

import { COMPLETIONS_KEY } from "./account-keys"
import { type EpisodeCompletion, completionFor, isEpisodeCompletion } from "./episode-completions"
import { invalidateMentorPanel } from "./mentor-panel-sync"
import {
  type Pull,
  type Reach,
  changeRows,
  fetchFresh,
  json,
  pullRows,
  pullViewNow,
  request,
  rowsIn,
  usePullView,
} from "./pull"
import { answeredThisVisit, getQueryClient } from "./query-client"

const ENDPOINT = "/api/completions"

export const completionsQuery = queryOptions<Pull<EpisodeCompletion>>({
  queryKey: COMPLETIONS_KEY,
  queryFn: () => pullRows(ENDPOINT, "completions", isEpisodeCompletion),
  refetchOnMount: query => !answeredThisVisit(query.state),
})

export const useCompletions = (enabled = true) => usePullView({ ...completionsQuery, enabled })

export const completionForSlug = (slug: string) =>
  completionFor(getQueryClient().getQueryData<Pull<EpisodeCompletion>>(COMPLETIONS_KEY)?.rows ?? [], slug)

export const completionsView = () => pullViewNow<EpisodeCompletion>(getQueryClient(), COMPLETIONS_KEY)

export const pullCompletions = (): Promise<Reach> =>
  fetchFresh(getQueryClient(), completionsQuery).then(
    pull => pull.reach,
    () => "unreachable",
  )

const holdPulls = () => getQueryClient().cancelQueries({ queryKey: COMPLETIONS_KEY })

const pullAfterWrite = () => {
  void getQueryClient().invalidateQueries({ queryKey: COMPLETIONS_KEY })
  invalidateMentorPanel()
}

const write = async (method: "POST" | "DELETE", slug: string) =>
  rowsIn(await request(ENDPOINT, json(method, { slug })), "completions", isEpisodeCompletion)

const settle = (rows: readonly EpisodeCompletion[]) =>
  changeRows<EpisodeCompletion>(getQueryClient(), COMPLETIONS_KEY, () => rows, { unconfirmed: false })

export const markFinished = (slug: string) => write("POST", slug)

export const unmarkFinished = (slug: string) => write("DELETE", slug)

const COMPLETION_WRITES = { id: "completions" }

export const markFinishedOptions = mutationOptions({
  mutationFn: markFinished,
  scope: COMPLETION_WRITES,
  onMutate: async (slug: string) => {
    await holdPulls()
    return {
      shown: changeRows<EpisodeCompletion>(
        getQueryClient(),
        COMPLETIONS_KEY,
        rows => (completionFor(rows, slug) ? rows : [{ slug, finishedAt: new Date().toISOString() }, ...rows]),
        { unconfirmed: true },
      ),
    }
  },
  onSuccess: settle,
  onError: (_error, slug, context) => {
    if (!context?.shown) return
    changeRows<EpisodeCompletion>(getQueryClient(), COMPLETIONS_KEY, rows => rows.filter(row => row.slug !== slug), {
      unconfirmed: false,
    })
  },
  onSettled: pullAfterWrite,
})

export const unmarkFinishedOptions = mutationOptions({
  mutationFn: unmarkFinished,
  scope: COMPLETION_WRITES,
  onMutate: async (slug: string) => {
    await holdPulls()
    const removed = completionForSlug(slug)
    changeRows<EpisodeCompletion>(getQueryClient(), COMPLETIONS_KEY, rows => rows.filter(row => row.slug !== slug), {
      unconfirmed: true,
    })
    return { removed }
  },
  onSuccess: settle,
  onError: (_error, _slug, context) => {
    const removed = context?.removed
    if (!removed) return
    changeRows<EpisodeCompletion>(getQueryClient(), COMPLETIONS_KEY, rows => [removed, ...rows], {
      unconfirmed: false,
    })
  },
  onSettled: pullAfterWrite,
})

export const useMarkFinished = () => useMutation(markFinishedOptions)

export const useUnmarkFinished = () => useMutation(unmarkFinishedOptions)
