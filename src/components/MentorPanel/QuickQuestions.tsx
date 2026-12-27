"use client"

import { usePathname } from "next/navigation"
import { useShallow } from "zustand/react/shallow"

import { useEffect, useEffectEvent, useMemo, useRef } from "react"

import { Button } from "@/components/ui/button"
import { isAnswering } from "@/lib/ask-phase"
import { useLinks } from "@/lib/links-sync"
import { lastRow, pageQuestions, periodGroups, periodLemmas } from "@/lib/mentor-page-context"
import { routeOf } from "@/lib/mentor-scope"
import { chatAsks } from "@/lib/mentor-session-sync"
import type { RecordsTarget } from "@/lib/records"
import { savedOn } from "@/lib/records-grid"
import { useRecordsDay, useRecordsWeek } from "@/lib/records-sync"
import { useUnits } from "@/lib/units-sync"
import { useMentorPanel } from "@/stores/mentor-panel"
import { useMentorSessions } from "@/stores/mentor-sessions"
import { useChatPlace, usePageContext } from "@/stores/page-context"

interface RowProps {
  hidden: boolean
  onShown: (row: HTMLElement, cardAnswered: boolean) => void
  onAsk: (text: string) => void
}

const Row = ({ hidden, onShown, onAsk, hasConfusable }: RowProps & { hasConfusable: boolean }) => {
  const { pathname, scope } = useChatPlace()
  const view = useMentorPanel(state => state.view.kind)
  const openedAt = useMentorPanel(state => state.openedAt)
  const pending = isAnswering(chatAsks.useTurn(scope))
  const followUps = useMentorSessions(state => state.followUps[scope] ?? null)
  const page = usePageContext(
    useShallow(state => ({
      episodeSlug: state.episode?.slug ?? null,
      answered: state.review?.answered != null,
      graded: state.review?.answered?.grading != null,
    })),
  )
  const questions = lastRow({
    view: view === "main" ? "main" : "practice",
    hidden,
    pending,
    scope,
    openedAt,
    answered: page.answered,
    followUps,
    pageQuestions: pageQuestions({
      pathname,
      episodeSlug: page.episodeSlug,
      hasConfusable,
      review: page.answered ? { graded: page.graded } : null,
    }),
  })
  const shown = questions.join("\n")
  const row = useRef<HTMLDivElement>(null)
  const wasAnswered = useRef(page.answered)
  const reveal = useEffectEvent(() => {
    if (!row.current) return
    onShown(row.current, page.answered && !wasAnswered.current)
    wasAnswered.current = page.answered
  })

  useEffect(() => {
    if (!page.answered) wasAnswered.current = false
    if (shown !== "") reveal()
  }, [shown, page.answered])

  if (questions.length === 0) return null
  return (
    <div ref={row} className="mt-4 -mb-3 flex flex-wrap gap-2">
      {questions.map(question => (
        <Button key={question} variant="chip" onClick={() => onAsk(question)}>
          {question}
        </Button>
      ))}
    </div>
  )
}

const RecordsRow = ({ target, ...props }: RowProps & { target: RecordsTarget }) => {
  const links = useLinks().data
  const units = useUnits().rows
  const day = useRecordsDay(target.kind === "day" ? target.day : null).data
  const week = useRecordsWeek(target.kind === "week" ? target.start : null).data
  const review = target.kind === "day" ? day?.review : week?.review
  const id = target.kind === "day" ? target.day : target.start
  const hasConfusable = useMemo(() => {
    const range: RecordsTarget = target.kind === "day" ? { kind: "day", day: id } : { kind: "week", start: id }
    const saved = new Map(
      units.flatMap((unit): [string, string][] =>
        unit.enrich ? [[unit.enrich.lemmaKey, unit.enrich.lemmaDisplay]] : [],
      ),
    )
    const period = periodLemmas({
      reviewed: review ? [...review.fresh, ...review.reviewed] : [],
      saved: units.flatMap(unit => (unit.enrich && savedOn(unit.createdAt, range) ? [unit.enrich.lemmaKey] : [])),
    })
    return periodGroups(links?.links ?? [], saved, period).length > 0
  }, [links, units, review, target.kind, id])
  return <Row {...props} hasConfusable={hasConfusable}></Row>
}

const QuickQuestions = (props: RowProps) => {
  const route = routeOf(usePathname())
  return route?.kind === "records" && (route.tab === "saved" || route.tab === "reviewed") ? (
    <RecordsRow {...props} target={route.target}></RecordsRow>
  ) : (
    <Row {...props} hasConfusable={false}></Row>
  )
}

export default QuickQuestions
