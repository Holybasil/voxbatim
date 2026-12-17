import {
  type FetchQueryOptions,
  type QueryClient,
  type QueryKey,
  type UseQueryOptions,
  isCancelledError,
  useQuery,
} from "@tanstack/react-query"

import { useHydrated } from "@/hooks/use-hydrated"

import { ME_KEY } from "./me"
import { VISIT_START, getQueryClient } from "./query-client"

export type Reach = "ok" | "signed-out" | "unreachable"

export interface Pull<Row> {
  reach: "ok" | "signed-out"
  rows: readonly Row[]
  unconfirmed?: true
}

export class SignedOut extends Error {
  constructor() {
    super("signed-out")
  }
}

export class Unreachable extends Error {
  constructor() {
    super("unreachable")
  }
}

export const reachOf = (error: unknown): Exclude<Reach, "ok"> =>
  error instanceof SignedOut ? "signed-out" : "unreachable"

export const rowsIn = <Row>(value: unknown, field: string, guard: (row: unknown) => row is Row): Row[] => {
  if (typeof value !== "object" || value === null) return []
  const list = (value as Record<string, unknown>)[field]
  return Array.isArray(list) ? list.filter(guard) : []
}

export const recheckSession = () => {
  const client = getQueryClient()
  if (client.getQueryData(ME_KEY) !== null) void client.invalidateQueries({ queryKey: ME_KEY })
}

export const knownSignedOut = () => getQueryClient().getQueryData(ME_KEY) === null

export const request = async (endpoint: string, init?: RequestInit): Promise<unknown> => {
  if (knownSignedOut()) throw new SignedOut()
  let response: Response
  try {
    response = await fetch(endpoint, init)
  } catch {
    throw new Unreachable()
  }
  if (response.status === 401) {
    recheckSession()
    throw new SignedOut()
  }
  if (!response.ok) throw new Unreachable()
  try {
    return await response.json()
  } catch {
    throw new Unreachable()
  }
}

export const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
})

export const pullRows = async <Row>(
  endpoint: string,
  field: string,
  guard: (row: unknown) => row is Row,
): Promise<Pull<Row>> => {
  try {
    return { reach: "ok", rows: rowsIn(await request(endpoint), field, guard) }
  } catch (error) {
    if (error instanceof SignedOut) return { reach: "signed-out", rows: [] }
    throw error
  }
}

export interface PullView<Row> {
  rows: readonly Row[]
  reach: Reach | null
  cached: boolean
  settled: boolean
}

interface PullState<Row> {
  data?: Pull<Row>
  dataUpdatedAt: number
  error: unknown
  errorUpdatedAt: number
}

const NO_ROWS: readonly never[] = []

export const viewOf = <Row>(state: PullState<Row> | undefined): PullView<Row> => {
  const data = state?.data
  const dataAt = data === undefined ? 0 : (state?.dataUpdatedAt ?? 0)
  const errorAt = state?.error ? state.errorUpdatedAt : 0
  const reach: Reach | null =
    errorAt >= VISIT_START && errorAt >= dataAt
      ? "unreachable"
      : data !== undefined && dataAt >= VISIT_START
        ? data.reach
        : null
  return {
    rows: data?.rows ?? NO_ROWS,
    reach,
    cached: data !== undefined && dataAt < VISIT_START,
    settled: data !== undefined || reach !== null,
  }
}

const HYDRATING_VIEW: PullView<never> = { rows: NO_ROWS, reach: null, cached: false, settled: false }

export const usePullView = <Row>(options: UseQueryOptions<Pull<Row>, Error, Pull<Row>, QueryKey>): PullView<Row> => {
  const hydrated = useHydrated()
  const view = viewOf(useQuery(options))
  return hydrated ? view : HYDRATING_VIEW
}

export const fetchFresh = <Data>(
  client: QueryClient,
  options: FetchQueryOptions<Data, Error, Data, QueryKey>,
): Promise<Data> =>
  client
    .fetchQuery({ ...options, staleTime: 0 })
    .catch((error: unknown) => (isCancelledError(error) ? fetchFresh(client, options) : Promise.reject(error)))

export const pullViewNow = <Row>(client: QueryClient, key: QueryKey) =>
  viewOf<Row>(client.getQueryState<Pull<Row>>(key))

export const changeRows = <Row>(
  client: QueryClient,
  key: QueryKey,
  change: (rows: readonly Row[]) => readonly Row[],
  { unconfirmed }: { unconfirmed: boolean },
): boolean => {
  const state = client.getQueryState<Pull<Row>>(key)
  const data = state?.data
  if (data?.reach === "signed-out") return false
  client.setQueryData<Pull<Row>>(
    key,
    { reach: "ok", rows: change(data?.rows ?? []), ...(unconfirmed ? { unconfirmed: true as const } : {}) },
    { updatedAt: data && state ? state.dataUpdatedAt : 0 },
  )
  return true
}

export const isConfirmedPull = (data: unknown) =>
  typeof data === "object" &&
  data !== null &&
  (data as Pull<unknown>).reach === "ok" &&
  (data as Pull<unknown>).unconfirmed === undefined
