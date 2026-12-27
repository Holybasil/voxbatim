"use client"

import { useQuery } from "@tanstack/react-query"

import type { ReactNode } from "react"

import SummaryBody from "@/components/SummaryBody"
import { Button } from "@/components/ui/button"
import { ThinkingDots } from "@/components/ui/thinking-dots"
import { failureOf } from "@/lib/mentor-exchange"
import { useDraft } from "@/lib/mentor-sync"
import { MENTOR_NOT_SET_UP } from "@/lib/not-set-up"
import { parsePartialJson } from "@/lib/partial-json"
import { draftSummary } from "@/lib/review-grade"
import { summaryDraftKey, summaryQuery } from "@/lib/review-sync"

const SessionSummary = ({
  sessionId,
  answered,
  title,
  aside,
  after,
  mentor = true,
}: {
  sessionId: string
  answered?: number
  title: string
  aside?: ReactNode
  after?: ReactNode
  mentor?: boolean
}) => {
  const summary = useQuery({ ...summaryQuery(sessionId, answered), enabled: mentor })
  const draft = useDraft(summaryDraftKey(sessionId))
  const done = summary.data?.status === "done" ? summary.data.summary : null
  const failure = summary.isError ? failureOf(summary.error) : null
  const settled = !mentor || done !== null || summary.isError
  return (
    <>
      <section className="flex flex-col gap-4 rounded-card bg-scrim/30 p-6 md:p-8">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-heading font-medium text-fg">{title}</h2>
          {aside}
        </div>
        {!mentor ? null : done ? (
          <SummaryBody summary={done}></SummaryBody>
        ) : summary.isError ? (
          <div className="flex flex-col gap-3">
            <p role="alert" className="text-meta text-fg-muted">
              {failure === "not-set-up"
                ? MENTOR_NOT_SET_UP
                : failure === "fuse"
                  ? "The mentor has done all it can for today; the summary will be written tomorrow."
                  : "Couldn’t write the summary."}
            </p>
            {failure !== "fuse" && failure !== "not-set-up" && (
              <Button className="self-start" onClick={() => void summary.refetch()}>
                Try again
              </Button>
            )}
          </div>
        ) : draft ? (
          <SummaryBody summary={draftSummary(parsePartialJson(draft))}></SummaryBody>
        ) : (
          <ThinkingDots label="Summing up" visible></ThinkingDots>
        )}
      </section>
      {settled && after}
    </>
  )
}

export default SessionSummary
