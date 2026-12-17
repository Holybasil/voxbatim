import { queryOptions, useQuery } from "@tanstack/react-query"

import { useHydrated } from "@/hooks/use-hydrated"
import { ME_KEY, type Me, type MeState, isMe, meStateOf } from "@/lib/me"
import { Unreachable } from "@/lib/pull"
import { answeredThisVisit } from "@/lib/query-client"

const fetchMe = async (): Promise<Me | null> => {
  let response: Response
  try {
    response = await fetch("/api/session")
  } catch {
    throw new Unreachable()
  }
  if (response.status === 401) return null
  if (!response.ok) throw new Unreachable()
  const body: unknown = await response.json().catch(() => null)
  if (!isMe(body)) throw new Unreachable()
  return body
}

const meQuery = queryOptions({
  queryKey: ME_KEY,
  queryFn: fetchMe,
  staleTime: query => (answeredThisVisit(query.state) ? Infinity : 0),
})

export const useMe = (): MeState => {
  const hydrated = useHydrated()
  const { data } = useQuery(meQuery)
  return hydrated ? meStateOf(data) : { status: "unknown" }
}

export const useMeAnswered = (): boolean => {
  const hydrated = useHydrated()
  const query = useQuery(meQuery)
  return hydrated && (Boolean(query.data) || answeredThisVisit(query))
}

export const useMayBeSignedIn = (): boolean => {
  const answered = useMeAnswered()
  const status = useMe().status
  return answered && status !== "signed-out"
}
