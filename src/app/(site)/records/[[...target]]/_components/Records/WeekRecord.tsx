"use client"

import { MessageSquareQuote, Mic, TrendingUp } from "lucide-react"
import { useReducedMotion } from "motion/react"

import { useEffect, useState } from "react"

import FoldCard, { CountBadge } from "@/components/FoldCard"
import { Button } from "@/components/ui/button"
import { replaceAddress } from "@/lib/entry-state"
import { type PractiseRow, WEAKNESS_NAMES, formatMissedOn, shadowPhrase } from "@/lib/mentor-overview"
import { startPracticeFromRecords, startShadowPractice } from "@/lib/mentor-session-sync"
import type { WeekNote } from "@/lib/records"
import { plural } from "@/lib/records-build"
import { isLatestWeek } from "@/lib/records-grid"
import { PRACTISE_NEXT_HASH } from "@/lib/records-route"
import { useRecordsCalendar, useRecordsWeek, useToday } from "@/lib/records-sync"
import { dayTotal } from "@/lib/review-history"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"
import ActivityCells from "./ActivityCells"
import { ReviewSection } from "./Review"
import Tiers from "./Tiers"
import WeekReview from "./WeekReview"
import { LoadFailed, Paragraphs } from "./parts"
import { SummarySkeleton } from "./skeletons"

export const WeekText = ({ start }: { start: string }) => {
  const query = useRecordsWeek(start)
  const today = useToday()
  const calendar = useRecordsCalendar(today)
  const tiers = isLatestWeek(calendar.data, today, start) && <Tiers></Tiers>
  if (query.isError && !query.data) return <LoadFailed what="week" onRetry={() => void query.refetch()}></LoadFailed>
  const week = query.data
  if (!week) return <SummarySkeleton></SummarySkeleton>
  const note = week.note
  const cells = (
    <ActivityCells
      listenedSeconds={week.listenedSeconds}
      episodes={week.episodes}
      brief={week.brief}
      saved={week.saved}
      explained={week.explained}
      reviewed={dayTotal(week.review)}
      learned={week.learned}
      shadowed={week.shadowed}
    ></ActivityCells>
  )
  const practise = note && note.practise.length + note.shadow.length > 0 && (
    <PractiseNext note={note} week={week.start}></PractiseNext>
  )

  if (note?.review)
    return (
      <div className="mx-auto flex w-full max-w-reading flex-col gap-8">
        <WeekReview
          review={note.review}
          learned={note.learned}
          cells={cells}
          practise={practise}
          tiers={tiers}
        ></WeekReview>
      </div>
    )

  return (
    <div className="mx-auto flex w-full max-w-reading flex-col gap-8">
      {cells}
      {note?.summary && note.summary.length > 0 ? (
        <Paragraphs paragraphs={note.summary}></Paragraphs>
      ) : (
        <p className="text-meta text-fg-muted">No summary for this week.</p>
      )}
      {tiers && <ReviewSection icon={TrendingUp} tint="text-success" title="Progress" action={tiers}></ReviewSection>}
      {practise}
    </div>
  )
}

const PractiseButton = ({ done, onPress }: { done: boolean; onPress: () => void }) => (
  <Button variant="secondary" size="sm" className="shrink-0" disabled={done} onClick={onPress}>
    {done ? "Done" : "Practice"}
  </Button>
)

const describe = (row: PractiseRow) =>
  row.kind === "pattern"
    ? [
        `${row.memberCount} ${plural(row.memberCount, "expression")}`,
        ...(row.missedOn.length > 0 ? [`Missed in review ${formatMissedOn(row.missedOn)}`] : []),
      ].join(" · ")
    : row.weakness
      ? WEAKNESS_NAMES[row.weakness]
      : row.reasons.join(" · ")

const ExpressionsCard = ({ note }: { note: WeekNote }) => {
  const [open, setOpen] = useState(true)
  const reduceMotion = useReducedMotion() ?? false
  return (
    <FoldCard
      icon={MessageSquareQuote}
      disc="bg-success/15 text-success"
      title={
        <>
          Expressions
          <CountBadge count={note.practise.length} className="ml-2 align-text-bottom font-normal"></CountBadge>
        </>
      }
      hint="Practice with the mentor."
      open={open}
      reduceMotion={reduceMotion}
      onToggle={() => setOpen(value => !value)}
    >
      <ul className="flex flex-col gap-6">
        {note.practise.map(row => (
          <li key={row.profileId} className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              {row.kind === "pattern" ? (
                <p lang={LEARNER_LANGUAGE} className="text-body text-fg">
                  {row.note}
                </p>
              ) : (
                <p className="text-body font-medium text-fg">{row.expression}</p>
              )}
              <span className="text-meta text-fg-muted">{describe(row)}</span>
            </div>
            <PractiseButton
              done={row.done}
              onPress={() =>
                startPracticeFromRecords({ overviewId: note.overviewId, period: note.period, rows: note.practise, row })
              }
            ></PractiseButton>
          </li>
        ))}
      </ul>
    </FoldCard>
  )
}

const ShadowingCard = ({ note, week }: { note: WeekNote; week: string }) => {
  const [open, setOpen] = useState(true)
  const reduceMotion = useReducedMotion() ?? false
  return (
    <FoldCard
      icon={Mic}
      disc="bg-caution/15 text-caution"
      title={
        <>
          Shadowing
          <CountBadge count={note.shadow.length} className="ml-2 align-text-bottom font-normal"></CountBadge>
        </>
      }
      hint="Shadow with the mentor."
      open={open}
      reduceMotion={reduceMotion}
      onToggle={() => setOpen(value => !value)}
    >
      <ul className="flex flex-col gap-6">
        {note.shadow.map(entry => (
          <li key={entry.word} className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="text-body font-medium text-fg">{entry.word}</p>
              {entry.noteZh ? (
                <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
                  {entry.noteZh}
                </p>
              ) : (
                <p className="text-meta text-fg-muted">{shadowPhrase(entry.kind, entry.sound)}</p>
              )}
            </div>
            <PractiseButton
              done={entry.done}
              onPress={() =>
                startShadowPractice({ overviewId: note.overviewId, week, words: note.shadow, word: entry.word })
              }
            ></PractiseButton>
          </li>
        ))}
      </ul>
    </FoldCard>
  )
}

const PractiseNext = ({ note, week }: { note: WeekNote; week: string }) => {
  useEffect(() => {
    if (window.location.hash !== `#${PRACTISE_NEXT_HASH}`) return
    document.getElementById(PRACTISE_NEXT_HASH)?.scrollIntoView({ block: "start" })
    replaceAddress(`${window.location.pathname}${window.location.search}`)
  }, [])

  return (
    <div
      id={PRACTISE_NEXT_HASH}
      className="grid scroll-mt-[calc(var(--chrome-top)+var(--content-gap))] items-start gap-3 md:grid-cols-2"
    >
      {note.practise.length > 0 && <ExpressionsCard note={note}></ExpressionsCard>}
      {note.shadow.length > 0 && <ShadowingCard note={note} week={week}></ShadowingCard>}
    </div>
  )
}
