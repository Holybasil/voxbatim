"use client"

import clsx from "clsx"
import { Check, RotateCcw } from "lucide-react"
import { useReducedMotion } from "motion/react"
import Link from "next/link"

import { type ReactNode, useEffect, useState } from "react"

import FoldCard, { CountBadge } from "@/components/FoldCard"
import PageState from "@/components/PageState"
import { Button } from "@/components/ui/button"
import { useWarm } from "@/hooks/use-warm"
import { useRecordsDay, useRecordsWeek } from "@/lib/records-sync"
import type { RecordsTarget } from "@/lib/related-expressions"
import { type DayDetail, type DayExpression, dayTotal } from "@/lib/review-history"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"
import { useExpressionMatch, useOpenExpression, usePrefetchExpressions } from "./RecordsExpression"
import { LoadFailed } from "./parts"
import { ReviewedSkeleton } from "./skeletons"

const CHIP_ROW = "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4"
const CHIP = "inline-flex min-h-9 items-center rounded-full bg-fg/10 px-3 text-meta font-medium text-fg"

const ExpressionChip = ({ target, children }: { target: RecordsTarget; children: ReactNode }) => {
  const open = useOpenExpression()
  const match = useExpressionMatch(target)
  if (!open || match.kind === "gone") return <span className={CHIP}>{children}</span>
  return (
    <button
      type="button"
      className={clsx(CHIP, "text-left outline-hidden transition-colors hover:bg-fg/15")}
      onClick={event => open(target, event.currentTarget)}
    >
      {children}
    </button>
  )
}

const GROUPS = {
  missed: {
    title: "Missed on first try",
    icon: RotateCcw,
    disc: "bg-fresh/15 text-fresh",
  },
  right: {
    title: "Right on first try",
    icon: Check,
    disc: "bg-success/15 text-success",
  },
}

const Group = ({ kind, items }: { kind: keyof typeof GROUPS; items: DayExpression[] }) => {
  const [open, setOpen] = useState(kind === "missed")
  const reduceMotion = useReducedMotion() ?? false
  if (items.length === 0) return null
  const group = GROUPS[kind]
  return (
    <FoldCard
      icon={group.icon}
      disc={group.disc}
      title={
        <>
          {group.title}
          <CountBadge count={items.length} className="ml-2 align-text-bottom font-normal"></CountBadge>
        </>
      }
      open={open}
      reduceMotion={reduceMotion}
      onToggle={() => setOpen(value => !value)}
    >
      <ul className="flex flex-col gap-4">
        {items.map(item => (
          <li key={`${item.lemmaKey}-${item.senseNo}`} className={CHIP_ROW}>
            <ExpressionChip target={{ lemmaKey: item.lemmaKey, senseNo: item.senseNo }}>
              {item.expression}
            </ExpressionChip>
            {item.senseZh && (
              <span lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
                {item.senseZh}
              </span>
            )}
          </li>
        ))}
      </ul>
    </FoldCard>
  )
}

const ReviewedList = ({
  detail,
  empty,
}: {
  detail: DayDetail
  empty: "reviewedEmptyToday" | "reviewedEmptyDay" | "reviewedEmptyWeek"
}) => {
  const prefetch = usePrefetchExpressions()
  const warm = useWarm()
  useEffect(() => prefetch?.(), [prefetch])

  const total = dayTotal(detail)
  if (total === 0) {
    return (
      <PageState placement="in-flow" voice={warm.voice} line={warm.line(empty)}>
        <Button render={<Link href="/review" />}>Review</Button>
      </PageState>
    )
  }

  const items = [...detail.reviewed, ...detail.fresh]
  return (
    <div className="flex flex-col gap-4">
      <Group kind="missed" items={items.filter(item => !item.right)}></Group>
      <Group kind="right" items={items.filter(item => item.right)}></Group>
    </div>
  )
}

export const DayReviewed = ({ dayKey, today }: { dayKey: string; today: string }) => {
  const query = useRecordsDay(dayKey)
  if (query.isError && !query.data) return <LoadFailed what="day" onRetry={() => void query.refetch()}></LoadFailed>
  if (!query.data) return <ReviewedSkeleton></ReviewedSkeleton>
  return (
    <ReviewedList
      detail={query.data.review}
      empty={dayKey === today ? "reviewedEmptyToday" : "reviewedEmptyDay"}
    ></ReviewedList>
  )
}

export const WeekReviewed = ({ start }: { start: string }) => {
  const query = useRecordsWeek(start)
  if (query.isError && !query.data) return <LoadFailed what="week" onRetry={() => void query.refetch()}></LoadFailed>
  if (!query.data) return <ReviewedSkeleton></ReviewedSkeleton>
  return <ReviewedList detail={query.data.review} empty="reviewedEmptyWeek"></ReviewedList>
}
