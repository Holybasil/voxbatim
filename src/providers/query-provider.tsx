"use client"

import { QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { persistQueryClient } from "@tanstack/react-query-persist-client"

import { type ReactNode, useEffect, useRef } from "react"

import { useMe } from "@/hooks/use-me"
import {
  ACCOUNT_CACHE_KEY,
  forgetAccountCache,
  persister,
  readStoredAccount,
  signedInElsewhere,
  writeStoredAccount,
} from "@/lib/account-cache"
import { shouldPersistQuery } from "@/lib/account-keys"
import { ME_KEY, accountChanged, accountOf } from "@/lib/me"
import { getQueryClient } from "@/lib/query-client"

const AccountWatcher = () => {
  const state = useMe()
  const client = useQueryClient()
  const current = accountOf(state)
  const previous = useRef<string | null>(null)

  useEffect(() => {
    if (current === null) return
    if (accountChanged(readStoredAccount(), current)) void forgetAccountCache(client)
    else if (previous.current === "" && current !== "")
      void client.invalidateQueries({ predicate: query => query.queryKey[0] !== ME_KEY[0] })
    previous.current = current
    writeStoredAccount(current)
  }, [current, client])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== ACCOUNT_CACHE_KEY || client.getQueryData(ME_KEY) !== null) return
      if (client.isFetching({ queryKey: ME_KEY }) > 0) return
      if (!signedInElsewhere(event.newValue, client.getQueryState(ME_KEY)?.dataUpdatedAt ?? 0)) return
      void client.invalidateQueries({ queryKey: ME_KEY })
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [client])

  return null
}

const persistOptions = {
  persister,
  maxAge: Infinity,
  buster: "2",
  dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
}

const QueryProvider = ({ children }: { children: ReactNode }) => {
  const client = getQueryClient()

  useEffect(() => {
    const [unsubscribe, restored] = persistQueryClient({ ...persistOptions, queryClient: client })
    void restored.catch(() => {})
    return unsubscribe
  }, [client])

  return (
    <QueryClientProvider client={client}>
      <AccountWatcher></AccountWatcher>
      {children}
    </QueryClientProvider>
  )
}

export default QueryProvider
