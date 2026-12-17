import { queryOptions } from "@tanstack/react-query"

import { LISTENING_KEY } from "./account-keys"
import { type ListeningTotal, isListeningTotal } from "./listening"
import { type Pull, json, knownSignedOut, pullRows, usePullView } from "./pull"
import { getQueryClient } from "./query-client"

const ENDPOINT = "/api/listening"

export type ListeningSend = "sent" | "refused" | "unreachable"

export const listeningQuery = queryOptions<Pull<ListeningTotal>>({
  queryKey: LISTENING_KEY,
  queryFn: () => pullRows(ENDPOINT, "listening", isListeningTotal),
  staleTime: 0,
})

export const useListeningTotals = (enabled = true) => usePullView({ ...listeningQuery, enabled })

export const saveListening = async (slug: string, seconds: number): Promise<ListeningSend> => {
  if (knownSignedOut()) return "refused"
  try {
    const response = await fetch(ENDPOINT, { ...json("POST", { slug, seconds }), keepalive: true })
    if (response.ok) {
      void getQueryClient().invalidateQueries({ queryKey: LISTENING_KEY })
      return "sent"
    }
    return response.status >= 500 ? "unreachable" : "refused"
  } catch {
    return "unreachable"
  }
}
