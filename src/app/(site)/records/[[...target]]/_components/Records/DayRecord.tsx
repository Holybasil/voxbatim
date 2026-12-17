"use client"

import PageState from "@/components/PageState"
import SummaryBody from "@/components/SummaryBody"
import { useWarm } from "@/hooks/use-warm"
import type { RecordsDay } from "@/lib/records"
import { summaryPending } from "@/lib/records-grid"
import { useRecordsDay } from "@/lib/records-sync"
import { dayTotal } from "@/lib/review-history"

import ActivityCells from "./ActivityCells"
import DayReview from "./DayReview"
import { LoadFailed, Paragraphs } from "./parts"
import { CellsSkeleton, SummarySkeleton } from "./skeletons"

export const DayText = ({ dayKey, today }: { dayKey: string; today: string }) =>
  dayKey === today ? <TodayText today={today}></TodayText> : <PastDayText dayKey={dayKey} today={today}></PastDayText>

const DayCells = ({ day }: { day: RecordsDay }) => (
  <ActivityCells
    listenedSeconds={day.listenedSeconds}
    episodes={day.episodes}
    brief={day.brief}
    saved={day.saved.length}
    explained={day.explained.length}
    reviewed={dayTotal(day.review)}
    learned={(day.review.learnedFresh ?? 0) + (day.review.learnedReviewed ?? 0)}
    shadowed={day.shadowed}
  ></ActivityCells>
)

const TodayText = ({ today }: { today: string }) => {
  const query = useRecordsDay(today)
  if (query.isError && !query.data) return <LoadFailed what="day" onRetry={() => void query.refetch()}></LoadFailed>
  return (
    <div className="mx-auto flex w-full max-w-reading flex-1 flex-col gap-8">
      {query.data ? (
        <>
          <DayCells day={query.data}></DayCells>
          <TodayOngoing></TodayOngoing>
        </>
      ) : (
        <CellsSkeleton></CellsSkeleton>
      )}
    </div>
  )
}

const TodayOngoing = () => {
  const warm = useWarm()
  return <PageState placement="in-flow" voice={warm.voice} line={warm.line("todayOngoing")}></PageState>
}

const PastDayText = ({ dayKey, today }: { dayKey: string; today: string }) => {
  const query = useRecordsDay(dayKey)
  if (query.isError && !query.data) return <LoadFailed what="day" onRetry={() => void query.refetch()}></LoadFailed>
  const day = query.data
  if (!day) return <SummarySkeleton></SummarySkeleton>

  const pending = summaryPending(day, today)
  return (
    <div className="mx-auto flex w-full max-w-reading flex-1 flex-col gap-8">
      <DayCells day={day}></DayCells>
      <DayComment day={day} pending={pending}></DayComment>
    </div>
  )
}

const DayComment = ({ day, pending }: { day: RecordsDay; pending: boolean }) => {
  if (day.note && (day.note.sections || day.note.next || day.note.lead)) return <DayReview note={day.note}></DayReview>
  if (day.note?.comment && day.note.comment.length > 0) return <Paragraphs paragraphs={day.note.comment}></Paragraphs>
  if (day.empty) return <p className="text-center text-body text-fg">A quiet day. Pick it up today.</p>
  if (pending) return <SummaryPending></SummaryPending>
  if (day.sessionSummary) return <SummaryBody summary={day.sessionSummary}></SummaryBody>
  return <p className="text-meta text-fg-muted">No summary for this day.</p>
}

const SummaryPending = () => {
  const warm = useWarm()
  return <PageState placement="in-flow" voice={warm.voice} line={warm.line("summaryPending")}></PageState>
}
