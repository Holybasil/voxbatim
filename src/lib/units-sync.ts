/**
 * Everything between the save control and `/api/units`.
 *
 * **Saving requires signing in, and there is no local fallback.** The query cache holds a copy of the
 * table for this visit and nothing more — it is never persisted — so a save that does not reach the
 * server did not happen, and the reader is told so.
 *
 * **Nothing here throws into the page.** Every failure reaches the caller as a `Reach`. Playback,
 * captions and translations must be untouched by any of it.
 */
import { mutationOptions, queryOptions, useMutation } from "@tanstack/react-query"

import { useMeAnswered } from "@/hooks/use-me"

import { LINKS_KEY, UNITS_KEY, UNIT_DETAILS_KEY } from "./account-keys"
import { invalidateMentorPanel } from "./mentor-panel-sync"
import {
  type Pull,
  type PullView,
  type Reach,
  changeRows,
  fetchFresh,
  json,
  pullRows,
  pullViewNow,
  reachOf,
  request,
  rowsIn,
  usePullView,
} from "./pull"
import { getQueryClient } from "./query-client"
import { RECORDS_KEY } from "./records-sync"
import { REVIEW_TODAY_KEY } from "./review-sync"
import { type Unit, type UnitDraft, type UnitEnrich, buildUnit, draftKey, isUnit, unitKey } from "./units-store"

export type { Reach } from "./pull"
export { reachOf as reachOfError } from "./pull"

const ENDPOINT = "/api/units"

/**
 * Whether this browser holds a session, as far as anything has found out.
 *
 * `unknown` until the units pull answers: the cookie is `httpOnly`, so the page cannot read it and
 * has no way to know before asking.
 */
export type AuthState = "unknown" | "signed-in" | "signed-out"

export const unitsQuery = queryOptions<Pull<Unit>>({
  queryKey: UNITS_KEY,
  queryFn: () => pullRows(ENDPOINT, "units", isUnit),
  staleTime: Infinity,
})

export const useUnits = () => usePullView({ ...unitsQuery, enabled: useMeAnswered() })

export const unitsNow = () => pullViewNow<Unit>(getQueryClient(), UNITS_KEY)

export const cachedUnit = (view: PullView<Unit>, id: string | null) =>
  id !== null && view.reach === "ok" ? view.rows.find(row => row.id === id) : undefined

export const pullUnits = (): Promise<Reach> =>
  fetchFresh(getQueryClient(), unitsQuery).then(pull => pull.reach, reachOf)

export const authStateOf = (reach: string | null): AuthState =>
  reach === "signed-out" ? "signed-out" : reach === "ok" ? "signed-in" : "unknown"

/**
 * Save, remove and update share one scope, so they run one after another. Save-then-unsave is two requests
 * whose order decides the result: a DELETE that lands before its POST finds nothing to delete, the
 * POST then creates the row, and the expression reappears at the next pull having been unsaved.
 */
const SCOPE = { id: "units" }

const SAVE_KEY = ["units", "save"] as const
const REMOVE_KEY = ["units", "remove"] as const
const UPDATE_KEY = ["units", "update"] as const

const putByKey = (unit: Unit) => (rows: readonly Unit[]) => {
  const key = unitKey(unit)
  return [...rows.filter(row => unitKey(row) !== key), unit]
}

const forgetSignedIn = () => getQueryClient().setQueryData<Pull<Unit>>(UNITS_KEY, { reach: "signed-out", rows: [] })

const holdPulls = () => getQueryClient().cancelQueries({ queryKey: UNITS_KEY })

const pullAfterWrite = () => {
  if (getQueryClient().isMutating({ mutationKey: ["units"] }) > 1) return
  void getQueryClient().invalidateQueries({ queryKey: UNITS_KEY })
  invalidateMentorPanel()
}

/**
 * Whether a save of this draft is still waiting on the server. While it is, the optimistic row
 * carries an id the table has never seen, so removing it would delete nothing.
 */
export const isSavePending = (draft: UnitDraft) =>
  getQueryClient().isMutating({
    mutationKey: SAVE_KEY,
    predicate: mutation => draftKey(mutation.state.variables as UnitDraft) === draftKey(draft),
  }) > 0

export const saveUnitOptions = mutationOptions({
  mutationKey: SAVE_KEY,
  scope: SCOPE,
  mutationFn: async (draft: UnitDraft) => {
    const [stored] = rowsIn(await request(ENDPOINT, json("POST", { units: [buildUnit(draft)] })), "units", isUnit)
    if (!stored) throw new Error("unreachable")
    return stored
  },
  onMutate: async (draft: UnitDraft) => {
    await holdPulls()
    const optimistic = buildUnit(draft)
    changeRows<Unit>(getQueryClient(), UNITS_KEY, putByKey(optimistic), { unconfirmed: true })
    return { optimistic }
  },
  onSuccess: stored => {
    changeRows<Unit>(getQueryClient(), UNITS_KEY, putByKey(stored), { unconfirmed: false })
  },
  onError: (error, _draft, context) => {
    if (reachOf(error) === "signed-out") return forgetSignedIn()
    const optimistic = context?.optimistic
    if (!optimistic) return
    changeRows<Unit>(getQueryClient(), UNITS_KEY, rows => rows.filter(row => row.id !== optimistic.id), {
      unconfirmed: false,
    })
  },
  onSettled: () => {
    pullAfterWrite()
    void getQueryClient().invalidateQueries({ queryKey: UNIT_DETAILS_KEY })
  },
})

export const removeUnitOptions = mutationOptions({
  mutationKey: REMOVE_KEY,
  scope: SCOPE,
  mutationFn: async (unit: Unit) => {
    await request(ENDPOINT, json("DELETE", { id: unit.id }))
  },
  onMutate: async (unit: Unit) => {
    await holdPulls()
    changeRows<Unit>(getQueryClient(), UNITS_KEY, rows => rows.filter(row => row.id !== unit.id), {
      unconfirmed: true,
    })
  },
  onSuccess: () => {
    changeRows<Unit>(getQueryClient(), UNITS_KEY, rows => rows, { unconfirmed: false })
  },
  onError: (error, unit) => {
    if (reachOf(error) === "signed-out") return forgetSignedIn()
    changeRows<Unit>(getQueryClient(), UNITS_KEY, putByKey(unit), { unconfirmed: false })
  },
  onSettled: pullAfterWrite,
})

export interface SourceChange {
  unit: Unit
  source: string
  senseZh: string
  lemma: Pick<UnitEnrich, "lemmaKey" | "lemmaDisplay">
}

export const isUpdatePending = (unitId: string, source: string) =>
  getQueryClient().isMutating({
    mutationKey: UPDATE_KEY,
    predicate: mutation => {
      const change = mutation.state.variables as SourceChange
      return change.unit.id === unitId && change.source === source
    },
  }) > 0

type Content = Pick<Unit, "contentSource" | "contentUpdatedAt"> & { senseZh: string; lemma: SourceChange["lemma"] }

const withContent = (id: string, content: Content) => (rows: readonly Unit[]) =>
  rows.map(row =>
    row.id === id
      ? {
          ...row,
          contentSource: content.contentSource,
          contentUpdatedAt: content.contentUpdatedAt,
          enrich: row.enrich && { ...row.enrich, ...content.lemma, senseZh: content.senseZh },
        }
      : row,
  )

export const updateSourceOptions = mutationOptions({
  mutationKey: UPDATE_KEY,
  scope: SCOPE,
  mutationFn: async ({ unit, source }: SourceChange) => {
    const [stored] = rowsIn(await request(ENDPOINT, json("PATCH", { id: unit.id, source })), "units", isUnit)
    if (!stored) throw new Error("unreachable")
    return stored
  },
  onMutate: async ({ unit, source, senseZh, lemma }: SourceChange) => {
    await holdPulls()
    changeRows<Unit>(
      getQueryClient(),
      UNITS_KEY,
      withContent(unit.id, { contentSource: source, contentUpdatedAt: new Date().toISOString(), senseZh, lemma }),
      { unconfirmed: true },
    )
  },
  onSuccess: stored => {
    changeRows<Unit>(getQueryClient(), UNITS_KEY, rows => rows.map(row => (row.id === stored.id ? stored : row)), {
      unconfirmed: false,
    })
  },
  onError: (error, { unit }) => {
    if (reachOf(error) === "signed-out") return forgetSignedIn()
    changeRows<Unit>(
      getQueryClient(),
      UNITS_KEY,
      withContent(unit.id, {
        contentSource: unit.contentSource,
        contentUpdatedAt: unit.contentUpdatedAt,
        senseZh: unit.enrich?.senseZh ?? "",
        lemma: { lemmaKey: unit.enrich?.lemmaKey ?? "", lemmaDisplay: unit.enrich?.lemmaDisplay ?? "" },
      }),
      { unconfirmed: false },
    )
  },
  onSettled: (_stored, _error, { unit, lemma }) => {
    pullAfterWrite()
    const client = getQueryClient()
    void client.invalidateQueries({ queryKey: UNIT_DETAILS_KEY })
    if (lemma.lemmaKey === unit.enrich?.lemmaKey) return
    void client.invalidateQueries({ queryKey: RECORDS_KEY })
    void client.invalidateQueries({ queryKey: REVIEW_TODAY_KEY })
    void client.invalidateQueries({ queryKey: LINKS_KEY })
  },
})

export const useSaveUnit = () => useMutation(saveUnitOptions)

export const useUpdateSource = () => useMutation(updateSourceOptions)

export const useRemoveUnit = () => useMutation(removeUnitOptions)
