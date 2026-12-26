"use client"

import { Tabs } from "@base-ui/react/tabs"
import clsx from "clsx"
import { AnimatePresence, type Variants, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"
import Link from "next/link"

import { type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react"

import PageState from "@/components/PageState"
import PausedState from "@/components/PausedState"
import { Button } from "@/components/ui/button"
import { useMediaQuery } from "@/hooks/use-media-query"
import { useWarm } from "@/hooks/use-warm"
import { crashSwitch } from "@/lib/crash-switch"
import { EASE_DRAWER, SLIDE_SECONDS } from "@/lib/motion"
import type { RecordsCalendar, RecordsTarget } from "@/lib/records"
import { hasNoRecords, savedOn, targetId, targetKey } from "@/lib/records-grid"
import type { RecordsTab } from "@/lib/records-route"
import { useMarkRecordSeen, useRecordsDay, useRecordsWeek } from "@/lib/records-sync"
import type { Unit } from "@/lib/units-store"

import SavedList from "../SavedList"
import SavedSkeleton from "../SavedList/SavedSkeleton"
import { DayText } from "./DayRecord"
import RecordsExpression from "./RecordsExpression"
import { DayReviewed, WeekReviewed } from "./Reviewed"
import { WeekText } from "./WeekRecord"
import { RecordLink } from "./parts"
import { TabSkeleton } from "./skeletons"

export type Step = -1 | 1

const SWIPE_PX = 48
const EDGE_PX = 24

const slide: Variants = {
  enter: ({ step, reduce }: { step: Step; reduce: boolean }) =>
    reduce ? { opacity: 0 } : { x: step > 0 ? "100%" : "-100%" },
  centre: { x: 0, opacity: 1 },
  exit: ({ step, reduce }: { step: Step; reduce: boolean }) =>
    reduce ? { opacity: 0 } : { x: step > 0 ? "-100%" : "100%" },
}

interface RecordsBodyProps {
  calendar: RecordsCalendar | undefined
  today: string
  failed: boolean
  paused: boolean
  onRetry: () => void
  target: RecordsTarget | null
  tab: RecordsTab
  holdUnit: boolean
  step: Step
  previous: RecordsTarget | null
  next: RecordsTarget | null
  onStep: (step: Step) => void
}

const RecordsBody = ({
  calendar,
  today,
  failed,
  paused,
  onRetry,
  target,
  tab,
  holdUnit,
  step,
  previous,
  next,
  onStep,
}: RecordsBodyProps) => {
  crashSwitch("records")
  const wide = useMediaQuery("(min-width: 48rem)", true)
  const reduceMotion = useReducedMotion() ?? false
  const root = useRef<HTMLDivElement>(null)
  const id = target ? `${targetId(target)}/${tab}` : null
  const shownId = useRef(id)
  const paneId = target ? targetId(target) : null
  const [claimed, setClaimed] = useState<string | null>(null)
  const [paneKey, setPaneKey] = useState(0)
  const [opened] = useState(() => Date.now())
  if (!calendar && paneId !== null && claimed !== paneId) setClaimed(paneId)
  if (calendar && claimed !== null) {
    setClaimed(null)
    if (paneId !== claimed) setPaneKey(key => key + 1)
  }

  useEffect(() => {
    if (shownId.current === id) return
    const first = shownId.current === null
    shownId.current = id
    if (!first) root.current?.closest("main")?.scrollTo({ top: 0 })
  }, [id])

  let content: ReactNode
  if (failed) {
    content = <LoadFailed tab={tab} paused={paused} onRetry={onRetry}></LoadFailed>
  } else if (!target) {
    content = calendar ? <NoRecords empty={hasNoRecords(calendar)}></NoRecords> : <TabSkeleton tab={tab}></TabSkeleton>
  } else {
    content = (
      <Pane
        key={paneKey}
        id={targetId(target)}
        step={step}
        reduceMotion={reduceMotion}
        swipe={wide ? undefined : startSwipe(onStep, previous, next)}
        className={clsx("flex-1", !wide && "-mx-4 px-4 pb-12")}
      >
        <Tabs.Panel value={tab} className="flex flex-1 flex-col outline-hidden">
          <TabContent target={target} tab={tab} today={today} holdUnit={holdUnit}></TabContent>
        </Tabs.Panel>
      </Pane>
    )
  }

  return (
    <div ref={root} className="flex flex-1 flex-col">
      <RecordsExpression>
        {content}
        {calendar && target && <SeenWriter target={target} since={opened}></SeenWriter>}
      </RecordsExpression>
    </div>
  )
}

const LoadFailed = ({ tab, paused, onRetry }: { tab: RecordsTab; paused: boolean; onRetry: () => void }) => {
  const warm = useWarm()
  const saved = tab === "saved"
  if (paused)
    return <PausedState what={saved ? "what you’ve saved can’t be shown" : "your records can’t be shown"}></PausedState>
  return (
    <PageState
      voice={warm.voice}
      line={
        saved ? "Couldn’t reach the server, so this page can’t show what you’ve saved." : "Couldn’t load your records"
      }
      sub={saved ? "Nothing is lost. It lives in the database, not in this browser." : undefined}
    >
      <Button onClick={onRetry}>Try again</Button>
    </PageState>
  )
}

const NoRecords = ({ empty }: { empty: boolean }) => {
  const warm = useWarm()
  const button = <Button render={<RecordLink href="/" />}>Go to listen</Button>
  if (!empty) return <div className="flex flex-col items-center justify-center gap-4 py-12 text-center">{button}</div>
  return (
    <PageState voice={warm.voice} line={warm.line("noRecords")}>
      {button}
    </PageState>
  )
}

const SeenWriter = ({ target, since }: { target: RecordsTarget; since: number }) => {
  const day = useRecordsDay(target.kind === "day" ? target.day : null, { freshSince: since })
  const week = useRecordsWeek(target.kind === "week" ? target.start : null, { freshSince: since })
  const note = target.kind === "day" ? day.data?.note : week.data?.note
  const seen = useMarkRecordSeen()
  const written = useRef(new Set<string>())
  const unseen = note && !note.seen ? note.id : null
  const { mutate } = seen

  useEffect(() => {
    if (unseen === null || written.current.has(unseen)) return
    written.current.add(unseen)
    mutate(unseen)
  }, [unseen, mutate])

  return null
}

const SavedTab = ({
  kind,
  id,
  hold,
  today,
}: {
  kind: RecordsTarget["kind"]
  id: string
  hold: boolean
  today: string
}) => {
  const warm = useWarm()
  const keep = useMemo(() => {
    const range: RecordsTarget = kind === "day" ? { kind, day: id } : { kind, start: id }
    return (unit: Unit) => savedOn(unit.createdAt, range)
  }, [kind, id])
  return (
    <Suspense fallback={<SavedSkeleton></SavedSkeleton>}>
      <SavedList
        keep={keep}
        hold={hold}
        empty={
          <PageState
            placement="in-flow"
            voice={warm.voice}
            line={warm.line(kind === "week" ? "markedEmptyWeek" : id === today ? "markedEmptyToday" : "markedEmptyDay")}
          >
            <Button render={<Link href="/" />}>Go to listen</Button>
          </PageState>
        }
      ></SavedList>
    </Suspense>
  )
}

const TabContent = ({
  target,
  tab,
  today,
  holdUnit,
}: {
  target: RecordsTarget
  tab: RecordsTab
  holdUnit: boolean
  today: string
}) => {
  if (tab === "saved")
    return <SavedTab kind={target.kind} id={targetKey(target)} hold={holdUnit} today={today}></SavedTab>
  if (target.kind === "week") {
    if (tab === "reviewed") return <WeekReviewed start={target.start}></WeekReviewed>
    return <WeekText start={target.start}></WeekText>
  }
  if (tab === "reviewed") return <DayReviewed dayKey={target.day} today={today}></DayReviewed>
  return <DayText dayKey={target.day} today={today}></DayText>
}

const Pane = ({
  id,
  step,
  reduceMotion,
  swipe,
  className,
  children,
}: {
  id: string
  step: Step
  reduceMotion: boolean
  swipe: ((down: React.PointerEvent) => void) | undefined
  className?: string
  children: ReactNode
}) => {
  const custom = { step, reduce: reduceMotion }
  return (
    <div className={clsx("relative flex touch-pan-y flex-col overflow-x-clip", className)} onPointerDown={swipe}>
      <AnimatePresence initial={false} mode="popLayout" custom={custom}>
        <m.div
          key={id}
          custom={custom}
          variants={slide}
          initial="enter"
          animate="centre"
          exit="exit"
          transition={{ duration: SLIDE_SECONDS, ease: EASE_DRAWER }}
          className="flex flex-1 flex-col"
        >
          {children}
        </m.div>
      </AnimatePresence>
    </div>
  )
}

const startSwipe =
  (onStep: (step: Step) => void, previous: RecordsTarget | null, next: RecordsTarget | null) =>
  (down: React.PointerEvent) => {
    if (down.clientX <= EDGE_PX) return
    const start = { x: down.clientX, y: down.clientY }
    const end = (up: PointerEvent) => {
      window.removeEventListener("pointerup", end)
      window.removeEventListener("pointercancel", cancel)
      const dx = up.clientX - start.x
      const dy = up.clientY - start.y
      if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return
      if (dx < 0 && next !== null) onStep(1)
      if (dx > 0 && previous !== null) onStep(-1)
    }
    const cancel = () => {
      window.removeEventListener("pointerup", end)
      window.removeEventListener("pointercancel", cancel)
    }
    window.addEventListener("pointerup", end)
    window.addEventListener("pointercancel", cancel)
  }

export default RecordsBody
