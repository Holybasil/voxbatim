import { queryOptions, skipToken, useMutation, useQuery } from "@tanstack/react-query"

import type { BubbleAnswer, OverviewAnswer, PractiseLeft } from "./mentor-overview"
import { SignedOut, json, request } from "./pull"
import { getQueryClient } from "./query-client"
import type { DayBounds } from "./review-sync"

export const PANEL_KEY = ["mentor-panel"] as const
export const BUBBLE_KEY = [...PANEL_KEY, "bubble"] as const
const PRACTISE_LEFT_KEY = ["practise-left"] as const
const OVERVIEW_KEY = [...PANEL_KEY, "overview"] as const
const overviewKey = (sessionId: string) => [...OVERVIEW_KEY, sessionId] as const

export type Signed<T> = { reach: "ok"; data: T } | { reach: "signed-out" }

const signed = async <T>(load: () => Promise<unknown>): Promise<Signed<T>> => {
  try {
    return { reach: "ok", data: (await load()) as T }
  } catch (error) {
    if (error instanceof SignedOut) return { reach: "signed-out" }
    throw error
  }
}

export const invalidateMentorPanel = () => {
  void getQueryClient().invalidateQueries({ queryKey: PANEL_KEY })
}

export const invalidateOverview = () => {
  void getQueryClient().invalidateQueries({ queryKey: OVERVIEW_KEY })
}

export const bubbleOptions = (enabled: boolean) =>
  queryOptions({
    queryKey: BUBBLE_KEY,
    queryFn: enabled ? () => signed<BubbleAnswer>(() => request("/api/mentor/bubble", json("POST", {}))) : skipToken,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  })

export const useBubble = (enabled: boolean) => useQuery(bubbleOptions(enabled))

export const invalidatePractiseLeft = () => {
  void getQueryClient().invalidateQueries({ queryKey: PRACTISE_LEFT_KEY })
}

export const usePractiseLeft = () =>
  useQuery(
    queryOptions({
      queryKey: PRACTISE_LEFT_KEY,
      queryFn: () =>
        signed<{ practise: PractiseLeft | null }>(() => request("/api/mentor/practise-left", json("POST", {}))),
      staleTime: 0,
      refetchOnWindowFocus: true,
      retry: false,
    }),
  )

export const useOverview = (day: DayBounds, enabled: boolean) =>
  useQuery(
    queryOptions({
      queryKey: overviewKey(day.sessionId),
      queryFn: enabled
        ? () => signed<OverviewAnswer>(() => request("/api/mentor/overview", json("POST", {})))
        : skipToken,
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: 1,
    }),
  )

export const useSaveGoal = () =>
  useMutation({
    mutationKey: [...PANEL_KEY, "goal"],
    scope: { id: "mentor-goal" },
    mutationFn: async (text: string) =>
      (await request("/api/mentor/goal", json("POST", { text }))) as { goal: string | null },
    onMutate: () => getQueryClient().cancelQueries({ queryKey: OVERVIEW_KEY }),
    onSuccess: ({ goal }) =>
      getQueryClient().setQueriesData<Signed<OverviewAnswer>>({ queryKey: OVERVIEW_KEY }, old =>
        old?.reach === "ok" ? { ...old, data: { ...old.data, goal } } : old,
      ),
    onSettled: invalidateMentorPanel,
  })
