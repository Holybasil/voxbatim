import { type QueryClient, queryOptions, useMutation, useQuery } from "@tanstack/react-query"

import { useSyncExternalStore } from "react"

import { useMe } from "@/hooks/use-me"

import { isRecord } from "../../shared/guards.ts"
import { localDayKey, msUntilNextDay } from "./finished-grid"
import type { BubbleAnswer } from "./mentor-overview"
import { BUBBLE_KEY, type Signed, invalidateMentorPanel, invalidatePractiseLeft } from "./mentor-panel-sync"
import { json, request } from "./pull"
import { getQueryClient } from "./query-client"
import type { RecordsCalendar, RecordsDay, RecordsWeek } from "./records"

export const RECORDS_KEY = ["records"] as const
const CALENDAR_KEY = [...RECORDS_KEY, "calendar"] as const
const DAY_KEY = [...RECORDS_KEY, "day"] as const
const WEEK_KEY = [...RECORDS_KEY, "week"] as const

const isCalendar = (value: unknown): value is RecordsCalendar =>
  isRecord(value) && isRecord(value.days) && isRecord(value.weeks) && typeof value.today === "string"

const isDay = (value: unknown): value is RecordsDay =>
  isRecord(value) &&
  typeof value.day === "string" &&
  isRecord(value.review) &&
  Array.isArray(value.episodes) &&
  Array.isArray(value.saved) &&
  Array.isArray(value.explained)

const isWeek = (value: unknown): value is RecordsWeek =>
  isRecord(value) &&
  typeof value.start === "string" &&
  typeof value.end === "string" &&
  Array.isArray(value.episodes) &&
  isRecord(value.review)

export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

const todayKey = () => localDayKey(new Date())

const watchToday = (changed: () => void) => {
  let timer: ReturnType<typeof setTimeout>
  const arm = () => {
    timer = setTimeout(
      () => {
        changed()
        arm()
      },
      msUntilNextDay(new Date()) + 1000,
    )
  }
  const visible = () => {
    if (document.visibilityState !== "visible") return
    clearTimeout(timer)
    changed()
    arm()
  }
  arm()
  document.addEventListener("visibilitychange", visible)
  return () => {
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", visible)
  }
}

export const useToday = () => useSyncExternalStore(watchToday, todayKey, todayKey)

const REFRESH = { staleTime: 0, refetchOnWindowFocus: true } as const

export const invalidateRecords = () => {
  void getQueryClient().invalidateQueries({ queryKey: RECORDS_KEY })
  invalidatePractiseLeft()
}

const calendarOptions = (timeZone: string, today: string, enabled: boolean) =>
  queryOptions({
    queryKey: [...CALENDAR_KEY, timeZone, today] as const,
    queryFn: async () => {
      const value = await request("/api/records", json("POST", { timeZone, today }))
      if (!isCalendar(value)) throw new Error("unusable records")
      return value
    },
    enabled,
    ...REFRESH,
  })

const useSignedIn = () => useMe().status === "signed-in"

export const useRecordsCalendar = (today: string = todayKey()) =>
  useQuery(calendarOptions(browserTimeZone(), today, useSignedIn()))

export const useRecordsDay = (day: string | null, { freshSince }: { freshSince?: number } = {}) => {
  const signedIn = useSignedIn()
  const timeZone = browserTimeZone()
  return useQuery({
    queryKey: [...DAY_KEY, timeZone, day ?? ""] as const,
    queryFn: async () => {
      const value = await request("/api/records/day", json("POST", { timeZone, day }))
      if (!isDay(value)) throw new Error("unusable day")
      return value
    },
    enabled: signedIn && day !== null,
    ...REFRESH,
    refetchOnMount: query => freshSince === undefined || query.state.dataUpdatedAt < freshSince,
  })
}

export const useRecordsWeek = (start: string | null, { freshSince }: { freshSince?: number } = {}) => {
  const signedIn = useSignedIn()
  const timeZone = browserTimeZone()
  return useQuery({
    queryKey: [...WEEK_KEY, timeZone, start ?? ""] as const,
    queryFn: async () => {
      const value = await request("/api/records/week", json("POST", { timeZone, start }))
      if (!isWeek(value)) throw new Error("unusable week")
      return value
    },
    enabled: signedIn && start !== null,
    ...REFRESH,
    refetchOnMount: query => freshSince === undefined || query.state.dataUpdatedAt < freshSince,
  })
}

const markInCaches = (client: QueryClient, id: string) => {
  client.setQueriesData<RecordsCalendar>({ queryKey: CALENDAR_KEY }, calendar => {
    if (!calendar) return calendar
    return {
      ...calendar,
      latestDay: calendar.latestDay?.id === id ? { ...calendar.latestDay, seen: true } : calendar.latestDay,
      latestWeek: calendar.latestWeek?.id === id ? { ...calendar.latestWeek, seen: true } : calendar.latestWeek,
    }
  })
  client.setQueriesData<RecordsDay>({ queryKey: DAY_KEY }, day =>
    day?.note?.id === id ? { ...day, note: { ...day.note, seen: true } } : day,
  )
  client.setQueriesData<RecordsWeek>({ queryKey: WEEK_KEY }, week =>
    week?.note?.id === id ? { ...week, note: { ...week.note, seen: true } } : week,
  )
  client.setQueryData<Signed<BubbleAnswer>>(BUBBLE_KEY, bubble => {
    if (bubble?.reach !== "ok") return bubble
    const { day, week } = bubble.data
    return {
      reach: "ok",
      data: {
        ...bubble.data,
        day: day?.id === id ? { ...day, seen: true } : day,
        week: week?.id === id ? { ...week, seen: true } : week,
      },
    }
  })
}

export const useMarkRecordSeen = () =>
  useMutation({
    mutationKey: [...RECORDS_KEY, "seen"],
    mutationFn: (id: string) => request("/api/records/seen", json("POST", { id })),
    onMutate: async id => {
      const client = getQueryClient()
      await Promise.all([
        client.cancelQueries({ queryKey: RECORDS_KEY }),
        client.cancelQueries({ queryKey: BUBBLE_KEY }),
      ])
      markInCaches(client, id)
    },
    onSettled: () => {
      void getQueryClient().invalidateQueries({ queryKey: RECORDS_KEY })
      invalidateMentorPanel()
    },
  })
