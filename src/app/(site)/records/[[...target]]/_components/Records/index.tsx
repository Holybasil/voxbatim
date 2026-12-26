"use client"

import { Tabs } from "@base-ui/react/tabs"
import clsx from "clsx"
import { usePathname } from "next/navigation"
import { useQueryState } from "nuqs"

import { Suspense, useEffect, useLayoutEffect, useState } from "react"

import { InlineBoundary } from "@/components/Boundary"
import PageShell from "@/components/PageShell"
import { useUnseenRecord } from "@/components/Records/RecordsDot"
import { Skeleton } from "@/components/ui/skeleton"
import { useMayBeSignedIn } from "@/hooks/use-me"
import { pausedUntilOfError } from "@/lib/db-paused"
import { SCROLL_ENTRY, replaceAddress } from "@/lib/entry-state"
import { localDayKey } from "@/lib/finished-grid"
import type { RecordsTarget } from "@/lib/records"
import { calendarUnseen, defaultTarget, sameTarget, stepTargets, targetKey } from "@/lib/records-grid"
import {
  RECORDS_TABS,
  type RecordsTab,
  claimedTarget,
  recordsPath,
  tabFromPath,
  targetFromPath,
} from "@/lib/records-route"
import { useRecordsCalendar, useToday } from "@/lib/records-sync"
import { unitParams } from "@/lib/unit-params"
import { type Reach, cachedUnit, pullUnits, useUnits } from "@/lib/units-sync"
import { showRecord } from "@/stores/records-visit"

import DatePicker from "./DatePicker"
import RecordsBody, { type Step } from "./RecordsBody"
import { rememberTab, showTab, useRememberedTab } from "./tab-memory"

const TAB_LABEL: Record<RecordsTab, string> = {
  summary: "Summary",
  saved: "Saved",
  reviewed: "Reviewed",
}

const tabLabel = (value: RecordsTab, target: RecordsTarget | null, today: string) =>
  value === "summary" && target?.kind === "day" && target.day === today ? "Stats" : TAB_LABEL[value]

const stepBetween = (from: RecordsTarget | null, to: RecordsTarget): Step =>
  from && targetKey(to) < targetKey(from) ? -1 : 1

const useUnitPull = (unit: string | null, go: boolean) => {
  const [pulled, setPulled] = useState<{ unit: string; reach: Reach } | null>(null)
  useEffect(() => {
    if (unit === null || !go) return
    let live = true
    void pullUnits().then(reach => {
      if (live) setPulled({ unit, reach })
    })
    return () => {
      live = false
    }
  }, [unit, go])
  return unit !== null && pulled?.unit === unit
}

const Records = ({ unit }: { unit: string | null }) => {
  const pathname = usePathname()
  const today = useToday()
  const calendar = useRecordsCalendar(today)
  const data = calendar.data
  const failed = calendar.isError && !calendar.isFetching && !data
  const unitsView = useUnits()
  const units = unitsView.rows
  const unitPulled = useUnitPull(unit, useMayBeSignedIn())
  const remembered = useRememberedTab()

  const { opens: early, unseen: earlyUnseen } = useUnseenRecord(today)
  const claimed = unit === null ? claimedTarget(pathname, today) : null
  const [landing, setLanding] = useState<{ target: RecordsTarget; fresh: boolean } | null>(null)
  if (landing && claimed) setLanding(null)

  const saved = unitPulled ? units.find(row => row.id === unit) : cachedUnit(unitsView, unit)
  const unitPath = saved ? recordsPath({ kind: "day", day: localDayKey(new Date(saved.createdAt)) }, "saved") : null
  const fromUnit = data && unitPath ? targetFromPath(unitPath, data, today) : null
  const waiting = unit !== null && !unitPulled && !saved
  const [shown, setShown] = useState<RecordsTarget | null>(null)
  const target = !data
    ? null
    : waiting
      ? (targetFromPath(pathname, data, today) ?? shown)
      : (fromUnit ?? targetFromPath(pathname, data, today) ?? landing?.target ?? defaultTarget(data, today))
  if (target && !sameTarget(target, shown)) setShown(target)
  const bodyTarget = data
    ? target
    : unit === null
      ? (claimed ?? early)
      : unitPath
        ? claimedTarget(unitPath, today)
        : null
  const unseen = data ? calendarUnseen(data, today) : earlyUnseen
  const fresh = unit === null && (landing ? landing.fresh : sameTarget(bodyTarget, unseen))
  if (data && target && unit === null && !claimed && !landing) setLanding({ target, fresh })
  const calendarShown = waiting && !target ? undefined : data
  const tab: RecordsTab =
    unit !== null ? "saved" : (tabFromPath(pathname) ?? (fresh ? "summary" : remembered) ?? "summary")
  const steps = target ? stepTargets(data, today, target) : null
  const labelWaits = bodyTarget === null && !failed && (!data || waiting)
  const [step, setStep] = useState<Step>(1)
  const waitingPath = unit !== null ? unitPath : !claimed && early ? recordsPath(early, tab) : null
  const path = target ? recordsPath(target, tab) : data ? null : waitingPath
  const query = unit !== null ? `?unit=${encodeURIComponent(unit)}` : ""

  useEffect(() => {
    if (path && path !== pathname) replaceAddress(`${path}${query}`)
  }, [path, pathname, query])

  const ready = target !== null
  useLayoutEffect(() => {
    showRecord(bodyTarget, fresh, ready)
  }, [bodyTarget, fresh, ready])

  useEffect(() => {
    if (ready) rememberTab(tab)
  }, [ready, tab])

  const go = (next: RecordsTarget, direction: Step) => {
    setStep(direction)
    replaceAddress(recordsPath(next, tab), { [SCROLL_ENTRY]: 0 })
  }
  const select = (next: RecordsTarget) => {
    if (!sameTarget(next, target)) go(next, stepBetween(target, next))
  }
  const stepBy = (direction: Step) => {
    const next = direction < 0 ? steps?.previous : steps?.next
    if (next) go(next, direction)
  }
  const pickTab = (next: RecordsTab) => {
    if (next === tab) return
    if (target) showTab(target, next)
    else rememberTab(next)
  }

  return (
    <Tabs.Root value={tab} onValueChange={value => pickTab(value as RecordsTab)} className="contents">
      <PageShell
        title="Records"
        fill
        tabs={
          <Tabs.List className="flex items-center gap-1">
            {RECORDS_TABS.map(value => {
              const waits = value === "summary" && labelWaits
              return (
                <Tabs.Tab
                  key={value}
                  value={value}
                  className={clsx(
                    "flex h-8 items-center rounded-full px-3 text-meta font-medium text-fg-muted outline-hidden transition-colors hover:text-fg data-active:text-fg",
                    !waits && "data-active:bg-fg/10",
                  )}
                >
                  {waits ? <Skeleton className="h-4 w-14"></Skeleton> : tabLabel(value, bodyTarget, today)}
                </Tabs.Tab>
              )
            })}
          </Tabs.List>
        }
        action={
          <DatePicker
            calendar={calendarShown}
            today={today}
            target={target}
            placeholder={bodyTarget ?? { kind: "day", day: today }}
            failed={failed}
            previous={steps?.previous ?? null}
            next={steps?.next ?? null}
            step={step}
            onSelect={select}
            onStep={stepBy}
          ></DatePicker>
        }
      >
        <InlineBoundary message="Records couldn’t load." className="py-12">
          <RecordsBody
            calendar={calendarShown}
            today={today}
            failed={failed}
            paused={pausedUntilOfError(calendar.error) !== null}
            onRetry={() => void calendar.refetch()}
            target={bodyTarget}
            tab={tab}
            holdUnit={waiting}
            step={step}
            previous={steps?.previous ?? null}
            next={steps?.next ?? null}
            onStep={stepBy}
          ></RecordsBody>
        </InlineBoundary>
      </PageShell>
    </Tabs.Root>
  )
}

const WithUnit = () => {
  const [unit] = useQueryState("unit", unitParams.unit)
  return <Records unit={unit}></Records>
}

const RecordsPage = () => (
  <Suspense fallback={<Records unit={null}></Records>}>
    <WithUnit></WithUnit>
  </Suspense>
)

export default RecordsPage
