"use client"

import { useQuery } from "@tanstack/react-query"

import { dayLearned, dayTotal } from "@/lib/review-history"
import { dayQuery } from "@/lib/review-sync"

const TodayCounts = ({ sessionId }: { sessionId: string }) => {
  const day = useQuery(dayQuery(sessionId))
  if (!day.data) return null
  const total = dayTotal(day.data.detail)
  const learned = dayLearned(day.data.detail)
  return (
    <p className="text-meta text-fg-muted">
      <span className="font-num">{total}</span> expression{total === 1 ? "" : "s"}
      {learned !== null && (
        <>
          {" · "}
          <span className="font-num">{learned}</span> learned
        </>
      )}
    </p>
  )
}

export default TodayCounts
