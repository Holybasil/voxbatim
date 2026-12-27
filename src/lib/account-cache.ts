import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister"
import type { QueryClient } from "@tanstack/react-query"

import { forgetBubbleDismissals } from "@/stores/mentor-panel"

import { forgetPutBacks, restorePutBacks } from "./episode-progress-sync"
import { ME_KEY } from "./me"
import { forgetDevice } from "./push-sync"

const ACCOUNT_KEY = "voxbatim:account"

export const ACCOUNT_CACHE_KEY = "voxbatim:account-cache"

const browserStorage = () => {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export const persister = createAsyncStoragePersister({
  storage: browserStorage(),
  key: ACCOUNT_CACHE_KEY,
  deserialize: cached => restorePutBacks(JSON.parse(cached)),
})

export const signedInElsewhere = (cached: string | null, after: number): boolean => {
  if (cached === null) return false
  try {
    const queries: unknown = JSON.parse(cached)?.clientState?.queries
    return (
      Array.isArray(queries) &&
      queries.some(
        query =>
          Array.isArray(query?.queryKey) &&
          query.queryKey[0] === ME_KEY[0] &&
          query.state?.data &&
          typeof query.state.dataUpdatedAt === "number" &&
          query.state.dataUpdatedAt > after,
      )
    )
  } catch {
    return false
  }
}

export const readStoredAccount = (): string | null => {
  try {
    return browserStorage()?.getItem(ACCOUNT_KEY) ?? null
  } catch {
    return null
  }
}

export const writeStoredAccount = (account: string) => {
  try {
    browserStorage()?.setItem(ACCOUNT_KEY, account)
  } catch {}
}

export const forgetAccountCache = async (client: QueryClient) => {
  client.removeQueries({ predicate: query => query.queryKey[0] !== ME_KEY[0] })
  forgetPutBacks()
  forgetBubbleDismissals()
  await persister.removeClient()
}

export const signOut = async (client: QueryClient) => {
  await forgetDevice().catch(() => {})
  await fetch("/api/session", { method: "DELETE" }).catch(() => {})
  client.clear()
  forgetPutBacks()
  forgetBubbleDismissals()
  await persister.removeClient()
  writeStoredAccount("")
  // A full page load drops everything the signed-out account left in memory.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/")
}
