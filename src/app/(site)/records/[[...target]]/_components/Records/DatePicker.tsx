"use client"

import { Popover } from "@base-ui/react/popover"
import NumberFlow from "@number-flow/react"
import clsx from "clsx"
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import Image from "next/image"

import { type KeyboardEvent, useMemo, useRef, useState } from "react"

import { useEpisodeBySlug } from "@/components/EpisodesProvider"
import { Button } from "@/components/ui/button"
import { type EpisodeListEntry, blurPlaceholder } from "@/lib/channels"
import { listenedMinutes } from "@/lib/listening"
import type { RecordsCalendar, RecordsTarget } from "@/lib/records"
import {
  type BarHeights,
  type CellRef,
  GRID_KEYS,
  type GridDay,
  type GridWeek,
  type MonthRef,
  addMonths,
  buildRecordsGrid,
  formatDayKey,
  formatWeekRange,
  monthIndex,
  monthOf,
  monthWeeks,
  moveInGrid,
  selectableDays,
  selectableWeeks,
  targetMonth,
  weekBarHeights,
} from "@/lib/records-grid"

import type { Step } from "./RecordsBody"
import { COVER_PX } from "./parts"

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
const BAR_PX = 24
const GRID_SLOTS = 4
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]
const TRANSPOSED: Record<string, string> = {
  ArrowLeft: "ArrowUp",
  ArrowRight: "ArrowDown",
  ArrowUp: "ArrowLeft",
  ArrowDown: "ArrowRight",
}

interface DatePickerProps {
  calendar: RecordsCalendar | undefined
  today: string
  target: RecordsTarget | null
  placeholder: RecordsTarget | null
  failed: boolean
  previous: RecordsTarget | null
  next: RecordsTarget | null
  step: Step
  onSelect: (target: RecordsTarget) => void
  onStep: (step: Step) => void
}

const DatePicker = ({
  calendar,
  today,
  target,
  placeholder,
  failed,
  previous,
  next,
  step,
  onSelect,
  onStep,
}: DatePickerProps) => {
  const [open, setOpen] = useState(false)
  const [offset, setOffset] = useState(0)
  const capsule = useRef<HTMLDivElement>(null)

  if (!calendar && failed) {
    return (
      <div className={CAPSULE}>
        <StepButton step={-1} kind="day" target={null} onStep={onStep}></StepButton>
        <span aria-disabled="true" className={clsx(TRIGGER, "opacity-40")}>
          Records
          <ChevronDown aria-hidden="true" className="size-4 text-fg-muted"></ChevronDown>
        </span>
        <StepButton step={1} kind="day" target={null} onStep={onStep}></StepButton>
      </div>
    )
  }

  const choose = (picked: RecordsTarget) => {
    setOpen(false)
    onSelect(picked)
  }

  const ready = calendar !== undefined
  const shown = target ?? placeholder
  const kind = shown?.kind ?? "day"

  return (
    <div ref={capsule} className={CAPSULE}>
      <StepButton step={-1} kind={kind} target={ready ? previous : null} onStep={onStep}></StepButton>
      <Popover.Root
        open={open && ready}
        onOpenChange={value => {
          if (value && !ready) return
          if (value) setOffset(0)
          setOpen(value)
        }}
      >
        <Popover.Trigger disabled={!ready} className={clsx(TRIGGER, !ready && "opacity-40")}>
          {shown ? <Label target={shown} step={step}></Label> : "Pick a day"}
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-fg-muted transition-transform duration-150 group-data-popup-open:rotate-180 motion-reduce:transition-none"
          ></ChevronDown>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner
            className="z-popup outline-hidden"
            anchor={capsule}
            sideOffset={8}
            collisionPadding={16}
            align="end"
          >
            <Popover.Popup className="flex w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col gap-4 rounded-card border border-fg/10 bg-panel p-4 text-fg-soft outline-hidden transition-[scale,opacity] duration-150 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0 tablet:w-auto">
              <Popover.Title className="sr-only">Pick a day or a week</Popover.Title>
              <Months
                calendar={calendar}
                today={today}
                target={target}
                offset={offset}
                onOffset={setOffset}
                onSelect={choose}
              ></Months>
              <Legend></Legend>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <StepButton step={1} kind={kind} target={ready ? next : null} onStep={onStep}></StepButton>
    </div>
  )
}

const CAPSULE = "glass flex h-10 min-w-0 shrink items-center gap-1 rounded-full p-1"

const TRIGGER =
  "group flex h-8 min-w-0 shrink items-center gap-2 rounded-full px-3 text-meta font-medium whitespace-nowrap text-fg outline-hidden select-none focus-visible:ring-2 focus-visible:ring-focus"

const Label = ({ target, step }: { target: RecordsTarget; step: Step }) => {
  if (target.kind === "week") {
    const range = formatWeekRange(target.start)
    return (
      <span className="min-w-0 truncate">
        <span className="sr-only">Week of </span>
        <span aria-live="polite">{range}</span>
      </span>
    )
  }
  const { month, day } = formatDayKey(target.day)
  return (
    <span className="flex items-baseline gap-2">
      <span className="sr-only" aria-live="polite">
        {month} {day}
      </span>
      <span aria-hidden="true">{month}</span>
      <NumberFlow aria-hidden="true" className="font-num" value={day} trend={step < 0 ? 1 : -1}></NumberFlow>
    </span>
  )
}

const StepButton = ({
  step,
  target,
  kind,
  onStep,
}: {
  step: Step
  target: RecordsTarget | null
  kind: RecordsTarget["kind"]
  onStep: (step: Step) => void
}) => (
  <button
    type="button"
    aria-label={`${step < 0 ? "Earlier" : "Later"} ${kind}`}
    aria-disabled={target === null}
    className="grid size-8 shrink-0 place-items-center rounded-full text-fg outline-hidden aria-disabled:opacity-40"
    onClick={() => {
      if (target !== null) onStep(step)
    }}
  >
    {step < 0 ? (
      <ChevronLeft aria-hidden="true" className="size-5"></ChevronLeft>
    ) : (
      <ChevronRight aria-hidden="true" className="size-5"></ChevronRight>
    )}
  </button>
)

const Months = ({
  calendar,
  today,
  target,
  offset,
  onOffset,
  onSelect,
}: {
  calendar: RecordsCalendar | undefined
  today: string
  target: RecordsTarget | null
  offset: number
  onOffset: (offset: number) => void
  onSelect: (target: RecordsTarget) => void
}) => {
  const grid = useMemo(() => buildRecordsGrid(calendar, today, 1), [calendar, today])
  const latest = monthOf(today)
  const earliest = useMemo(() => {
    const first = [...selectableDays(calendar, today), ...selectableWeeks(calendar, today)].sort()[0]
    return monthOf(first ?? today)
  }, [calendar, today])
  const right = addMonths(target ? targetMonth(target) : monthOf(today), offset)
  const left = addMonths(right, -1)
  const leftWeeks = monthWeeks(grid, left, today)
  const rightWeeks = monthWeeks(grid, right, today)
  const visible = [...leftWeeks, ...rightWeeks].filter(week => !week.isCurrent && !week.elsewhere)
  const scaled = weekBarHeights(visible.map(week => week.bars))
  const heights = new Map(visible.map((week, index) => [week.key, scaled[index]]))
  const canLater = monthIndex(right) < monthIndex(latest)

  return (
    <div className="flex gap-6">
      <Month
        month={left}
        weeks={leftWeeks}
        heights={heights}
        target={target}
        onSelect={onSelect}
        earlier={monthIndex(left) > monthIndex(earliest) ? () => onOffset(offset - 1) : null}
        className="max-md:hidden"
      ></Month>
      <Month
        month={right}
        weeks={rightWeeks}
        heights={heights}
        target={target}
        onSelect={onSelect}
        earlier={monthIndex(right) > monthIndex(earliest) ? () => onOffset(offset - 1) : null}
        earlierOnPhoneOnly
        later={canLater ? () => onOffset(offset + 1) : null}
        className="w-full tablet:w-auto"
      ></Month>
    </div>
  )
}

const MonthNav = ({
  label,
  onPress,
  className,
  children,
}: {
  label: string
  onPress: (() => void) | null
  className: string
  children: React.ReactNode
}) => (
  <Button
    variant="icon"
    size="sm"
    aria-label={label}
    aria-disabled={onPress === null}
    className={clsx("absolute top-1", className)}
    onClick={() => onPress?.()}
  >
    {children}
  </Button>
)

const Month = ({
  month,
  weeks,
  heights,
  target,
  onSelect,
  earlier,
  earlierOnPhoneOnly = false,
  later,
  className,
}: {
  month: MonthRef
  weeks: GridWeek[]
  heights: ReadonlyMap<string, BarHeights | null>
  target: RecordsTarget | null
  onSelect: (target: RecordsTarget) => void
  earlier: (() => void) | null
  earlierOnPhoneOnly?: boolean
  later?: (() => void) | null
  className: string
}) => {
  const covers = useEpisodeBySlug()
  const name = `${MONTH_NAMES[month.month]} ${month.year}`
  const selected: CellRef | null = !target
    ? null
    : target.kind === "day"
      ? { kind: "day", key: target.day }
      : { kind: "week", key: target.start }
  const cells = useRef(new Map<string, HTMLButtonElement>())
  const [focused, setFocused] = useState<CellRef | null>(null)
  const present = (cell: CellRef | null) =>
    cell !== null &&
    weeks.some(week =>
      cell.kind === "week"
        ? week.key === cell.key && week.selectable
        : week.days.some(day => day.key === cell.key && day.selectable),
    )
  const firstDay = weeks.flatMap(week => week.days.filter(day => day.selectable)).at(0)
  const firstWeek = weeks.find(week => week.selectable)
  const fallback: CellRef | null = firstDay
    ? { kind: "day", key: firstDay.key }
    : firstWeek
      ? { kind: "week", key: firstWeek.key }
      : null
  const active = [focused, selected, fallback].find(present) ?? null

  const register = (id: string) => (node: HTMLButtonElement) => {
    cells.current.set(id, node)
    return () => {
      cells.current.delete(id)
    }
  }

  const move = (event: KeyboardEvent) => {
    if (!GRID_KEYS.has(event.key) || active === null) return
    const key = TRANSPOSED[event.key]
    if (!key) return
    event.preventDefault()
    const cell = moveInGrid(weeks, active, key)
    if (cell) cells.current.get(`${cell.kind}:${cell.key}`)?.focus()
  }

  return (
    <div className={clsx("flex flex-col gap-1", className)}>
      <div className="relative flex h-11 items-center justify-center text-body font-medium text-fg">
        <MonthNav label="Earlier month" onPress={earlier} className={clsx("left-1", earlierOnPhoneOnly && "md:hidden")}>
          <ChevronLeft aria-hidden="true"></ChevronLeft>
        </MonthNav>
        {name}
        {later !== undefined && (
          <MonthNav label="Later month" onPress={later} className="right-1">
            <ChevronRight aria-hidden="true"></ChevronRight>
          </MonthNav>
        )}
      </div>
      <div
        role="grid"
        aria-label={name}
        className="flex flex-col tablet:w-84"
        onKeyDown={move}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null)
        }}
      >
        <div className="grid grid-cols-8" aria-hidden="true">
          {WEEKDAYS.map(day => (
            <span key={day} className="flex h-6 items-center justify-center text-label text-fg-muted">
              {day}
            </span>
          ))}
        </div>
        {weeks.map(week => {
          const weekSelected = selected?.kind === "week" && selected.key === week.key
          return (
            <div key={week.key} role="row" className={clsx("grid grid-cols-8 rounded-row", weekSelected && "bg-fg/10")}>
              {week.days.map(day => (
                <DayCell
                  key={day.key}
                  day={day}
                  covers={covers}
                  selected={selected?.kind === "day" && selected.key === day.key}
                  tabbable={active?.kind === "day" && active.key === day.key}
                  register={register(`day:${day.key}`)}
                  onFocus={() => setFocused({ kind: "day", key: day.key })}
                  onSelect={() => onSelect({ kind: "day", day: day.key })}
                ></DayCell>
              ))}
              <WeekCell
                week={week}
                heights={heights.get(week.key) ?? null}
                tabbable={active?.kind === "week" && active.key === week.key}
                register={register(`week:${week.key}`)}
                onFocus={() => setFocused({ kind: "week", key: week.key })}
                onSelect={() => onSelect({ kind: "week", start: week.key })}
              ></WeekCell>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const dayLabel = (day: GridDay) => {
  const { month, day: date } = formatDayKey(day.key)
  const parts = [`${day.isToday ? "Today, " : ""}${month} ${date}`]
  const data = day.data
  if (data) {
    const minutes = listenedMinutes(data.listenedSeconds)
    if (minutes > 0) parts.push(`${minutes} min listened`)
    if (data.reviewed > 0) parts.push(`${data.reviewed} reviewed`)
  }
  return parts.join(", ")
}

const CELL = "relative flex aspect-square w-full items-center justify-center text-meta font-num outline-hidden"

const DayCell = ({
  day,
  covers,
  selected,
  tabbable,
  register,
  onFocus,
  onSelect,
}: {
  day: GridDay
  covers: ReadonlyMap<string, EpisodeListEntry>
  selected: boolean
  tabbable: boolean
  register: (node: HTMLButtonElement) => () => void
  onFocus: () => void
  onSelect: () => void
}) => {
  if (day.outside) return <span role="gridcell" aria-hidden="true" className={CELL}></span>
  const episodes = day.data?.episodes ?? []
  const filled = episodes.length > 0
  const reviewed = (day.data?.reviewed ?? 0) > 0
  const { day: date } = formatDayKey(day.key)
  const face = (
    <>
      {filled && !day.isToday && <Covers episodes={episodes} covers={covers}></Covers>}
      <span className="relative">{date}</span>
      {reviewed && (
        <span
          aria-hidden="true"
          className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-accent"
        ></span>
      )}
    </>
  )
  const shape = clsx(
    "rounded-row",
    day.isToday
      ? clsx("bg-fg text-on-fg", selected && "ring-1 ring-fg ring-offset-2 ring-offset-panel")
      : selected && (filled ? "ring-1 ring-fg" : "ring-1 ring-fg ring-inset"),
  )

  if (!day.selectable) {
    return (
      <span
        role="gridcell"
        aria-hidden="true"
        className={clsx(CELL, shape, day.isFuture ? "text-fg-faint opacity-50" : "text-fg-faint")}
      >
        {face}
      </span>
    )
  }
  return (
    <span role="gridcell" className="flex">
      <button
        ref={register}
        type="button"
        tabIndex={tabbable ? 0 : -1}
        aria-label={dayLabel(day)}
        aria-pressed={selected}
        className={clsx(
          CELL,
          shape,
          !day.isToday && "text-fg",
          "transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-focus",
        )}
        onFocus={onFocus}
        onClick={onSelect}
      >
        {face}
      </button>
    </span>
  )
}

const Covers = ({
  episodes,
  covers,
}: {
  episodes: readonly { slug: string; finished: boolean }[]
  covers: ReadonlyMap<string, EpisodeListEntry>
}) => {
  const shown = episodes.length > GRID_SLOTS ? episodes.slice(0, GRID_SLOTS) : episodes
  return (
    <span aria-hidden="true" className="absolute inset-0 [clip-path:inset(0_round_var(--radius-row))]">
      {shown.length === 1 ? (
        <Cover finished={shown[0].finished} entry={covers.get(shown[0].slug)}></Cover>
      ) : (
        <span className="grid size-full grid-cols-2 grid-rows-2 gap-px">
          {shown.map(episode => (
            <span key={episode.slug} className="block size-full overflow-hidden">
              <Cover finished={episode.finished} entry={covers.get(episode.slug)}></Cover>
            </span>
          ))}
        </span>
      )}
      <span className="absolute inset-0 bg-scrim/35"></span>
    </span>
  )
}

const Cover = ({ finished, entry }: { finished: boolean; entry: EpisodeListEntry | undefined }) =>
  entry?.imageURL ? (
    <Image
      src={entry.imageURL}
      placeholder={blurPlaceholder(entry.imageBlur)}
      alt=""
      width={COVER_PX}
      height={COVER_PX}
      quality={90}
      className={clsx("block size-full bg-fg/40 object-cover", !finished && "opacity-50")}
    ></Image>
  ) : (
    <span className={clsx("block size-full", finished ? "bg-fg/40" : "bg-fg/20")}></span>
  )

const BAR_CLASSES: [keyof BarHeights, string][] = [
  ["listened", "bg-fg-soft"],
  ["reviewed", "bg-success"],
  ["learned", "bg-learned"],
]

const WeekCell = ({
  week,
  heights,
  tabbable,
  register,
  onFocus,
  onSelect,
}: {
  week: GridWeek
  heights: BarHeights | null
  tabbable: boolean
  register: (node: HTMLButtonElement) => () => void
  onFocus: () => void
  onSelect: () => void
}) => {
  const base = "flex aspect-square w-full items-end justify-center gap-1 rounded-row pb-2 outline-hidden"
  if (week.elsewhere) return <span role="gridcell" aria-hidden="true" className={base}></span>
  const bars = week.isCurrent ? null : (
    <>
      {BAR_CLASSES.map(([kind, className]) => {
        const share = heights?.[kind] ?? 0
        return (
          <span
            key={kind}
            aria-hidden="true"
            className={clsx("w-1.5 rounded-mark", className)}
            style={{ height: share > 0 ? `${Math.max(2, Math.round(share * BAR_PX))}px` : 0 }}
          ></span>
        )
      })}
    </>
  )
  if (!week.selectable) {
    return (
      <span role="gridcell" aria-hidden="true" className={base}>
        {bars}
      </span>
    )
  }
  return (
    <span role="gridcell" className="flex">
      <button
        ref={register}
        type="button"
        tabIndex={tabbable ? 0 : -1}
        aria-label={`Week of ${formatWeekRange(week.key)}`}
        className={clsx(base, "transition-colors hover:bg-fg/10 focus-visible:ring-2 focus-visible:ring-focus")}
        onFocus={onFocus}
        onClick={onSelect}
      >
        {bars}
      </button>
    </span>
  )
}

const LEGEND = [
  { label: "listened", className: "bg-fg-soft" },
  { label: "reviewed", className: "bg-success" },
  { label: "learned", className: "bg-learned" },
]

const Legend = () => (
  <div
    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-label text-fg-muted"
    aria-hidden="true"
  >
    <span className="flex items-center gap-1">
      <span className="size-1 rounded-full bg-accent"></span>
      reviewed
    </span>
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {LEGEND.map(item => (
        <span key={item.label} className="flex items-center gap-1">
          <span className={clsx("size-1.5 rounded-mark", item.className)}></span>
          {item.label}
        </span>
      ))}
    </span>
  </div>
)

export default DatePicker
