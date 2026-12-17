"use client"

import { Dialog } from "@base-ui/react/dialog"
import clsx from "clsx"
import { ChevronLeft, X } from "lucide-react"
import { AnimatePresence, type Variants, useIsPresent, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import ExpressionExplanation, { DetailsFailedNote } from "@/components/ExpressionExplanation"
import { Button } from "@/components/ui/button"
import { MentorIcon } from "@/components/ui/mentor-icon"
import { useMediaQuery } from "@/hooks/use-media-query"
import { EMPTY_LINK_MAP, type LinkMap, type Relation } from "@/lib/expression-links"
import { EASE_DRAWER, SLIDE_SECONDS } from "@/lib/motion"
import {
  type ExpressionEntry,
  type PlacedLanes,
  type RelatedLemma,
  emptyRelated,
  newestOf,
  relatedCount,
  relatedOf,
  resolveEntry,
} from "@/lib/related-expressions"
import { expressionName } from "@/lib/saved-groups"
import type { ExpressionDetail } from "@/lib/unit-details"
import type { Unit } from "@/lib/units-store"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import RelatedExpressions from "./RelatedExpressions"

const GREETING: Record<Relation | "home", string> = {
  home: "Get into it!",
  near: "A close relative!",
  related: "We go together!",
  confusable: "Don’t mix us up!",
  contrast: "Total opposites!",
}

type Step = 1 | -1

const SLIDE_PX = 24

const slide: Variants = {
  enter: ({ step, reduce }: { step: Step; reduce: boolean }) =>
    reduce ? { opacity: 0 } : { x: SLIDE_PX * step, opacity: 0 },
  centre: { x: 0, opacity: 1 },
  exit: ({ step, reduce }: { step: Step; reduce: boolean }) =>
    reduce ? { opacity: 0 } : { x: -SLIDE_PX * step, opacity: 0 },
}

const Page = ({ children }: { children: ReactNode }) => {
  const present = useIsPresent()
  return (
    <div inert={!present} className="flex flex-col gap-8 px-6 pt-6 pb-[max(2rem,env(safe-area-inset-bottom))] md:px-8">
      {children}
    </div>
  )
}

interface ExpressionDialogProps {
  open: boolean
  stack: readonly ExpressionEntry[]
  units: readonly Unit[]
  links: LinkMap | undefined
  details: Record<string, ExpressionDetail> | undefined
  detailsFailed: boolean
  onClose: () => void
  onClosed: () => void
  onPush: (entry: ExpressionEntry) => void
  onBack: () => void
  finalFocus: () => boolean
  morphFrom?: DOMRect | null
  retryLinks?: (() => void) | null
  placeholder?: ReactNode
}

const ExpressionDialog = ({
  open,
  stack,
  units,
  links,
  details,
  detailsFailed,
  onClose,
  onClosed,
  onPush,
  onBack,
  finalFocus,
  morphFrom = null,
  retryLinks = null,
  placeholder = null,
}: ExpressionDialogProps) => {
  const popup = useRef<HTMLDivElement | null>(null)
  const placePopup = useCallback(
    (node: HTMLDivElement) => {
      popup.current = node
      const release = () => {
        popup.current = null
      }
      if (!morphFrom) return release
      const box = node.getBoundingClientRect()
      const inset = [
        morphFrom.top - box.top,
        box.right - morphFrom.right,
        box.bottom - morphFrom.bottom,
        morphFrom.left - box.left,
      ]
      node.style.setProperty(
        "--morph-clip",
        `inset(${inset.map(side => `${Math.max(0, side)}px`).join(" ")} round var(--radius-card))`,
      )
      return release
    },
    [morphFrom],
  )
  const title = useRef<HTMLHeadingElement | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const top = stack.at(-1) ?? null
  const reduceMotion = useReducedMotion() ?? false
  const wide = useMediaQuery("(min-width: 48rem)", false)
  const [folded, setFolded] = useState<ReadonlySet<Relation>>(() => new Set())
  const [lanes, setLanes] = useState<ReadonlyMap<string, PlacedLanes>>(() => new Map())
  const [lanesWide, setLanesWide] = useState(wide)
  if (wide !== lanesWide) {
    setLanesWide(wide)
    setLanes(new Map())
  }

  const current = useMemo(() => {
    const unit = top ? resolveEntry(top, units) : undefined
    if (!top || !unit) return null
    const lemma = unit.kind === "selection" ? (unit.enrich?.lemmaKey ?? null) : null
    const related = lemma ? relatedOf(lemma, units, links ?? EMPTY_LINK_MAP) : emptyRelated()
    return { entry: top, depth: stack.length, unit, related }
  }, [top, stack.length, units, links])

  const [shown, setShown] = useState(current)
  if (current && current !== shown) setShown(current)
  const view = current ?? shown

  const viewKey = view ? view.entry.unitId : null
  const [depthSeen, setDepthSeen] = useState(view?.depth ?? 0)
  const [step, setStep] = useState<Step>(1)
  if (view && view.depth !== depthSeen) {
    setStep(view.depth > depthSeen ? 1 : -1)
    setDepthSeen(view.depth)
  }

  const fitting = useRef({ wide, reduceMotion, swapping: false })
  useEffect(() => {
    fitting.current.wide = wide
    fitting.current.reduceMotion = reduceMotion
    if (!wide) scroller.current?.style.removeProperty("height")
  }, [wide, reduceMotion])

  const lastKey = useRef<string | null>(null)
  useLayoutEffect(() => {
    const previous = lastKey.current
    lastKey.current = open ? viewKey : null
    if (!open || previous === null || viewKey === null || previous === viewKey) return
    fitting.current.swapping = true
    scroller.current?.scrollTo({ top: 0 })
    title.current?.focus({ preventScroll: true })
  }, [viewKey, open])

  const measured = useCallback((box: HTMLDivElement | null) => {
    if (!box) return
    const fit = () => {
      const frame = scroller.current
      if (!frame) return
      const { wide, reduceMotion, swapping } = fitting.current
      if (!wide) return frame.style.removeProperty("height")
      const sliding = swapping && !reduceMotion
      frame.style.transition = sliding ? `height ${SLIDE_SECONDS * 1000}ms var(--ease-drawer)` : "none"
      if (sliding) frame.style.overflowY = "hidden"
      frame.style.height = `${box.getBoundingClientRect().height}px`
    }
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const fold = useCallback(
    (relation: Relation) =>
      setFolded(current => {
        const next = new Set(current)
        if (!next.delete(relation)) next.add(relation)
        return next
      }),
    [],
  )

  const place = useCallback(
    (placed: PlacedLanes) => {
      if (viewKey !== null) setLanes(current => new Map(current).set(viewKey, placed))
    },
    [viewKey],
  )

  const pick = (item: RelatedLemma, relation: Relation) =>
    onPush({ unitId: newestOf(item.units).id, lemmaKey: item.lemmaKey, via: relation })

  const greeting = view ? GREETING[view.depth > 1 ? (view.entry.via ?? "home") : "home"] : GREETING.home
  const unit = view?.unit
  const name = unit ? expressionName(unit) : ""
  const detail = unit ? details?.[unit.id] : undefined
  const hasRelated = view !== null && relatedCount(view.related) > 0

  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next) onClose()
      }}
      onOpenChangeComplete={next => {
        if (next) return
        fitting.current.swapping = false
        setFolded(new Set())
        setLanes(new Map())
        onClosed()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          forceRender
          className="fixed inset-0 z-modal min-h-dvh bg-scrim/50 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none"
        ></Dialog.Backdrop>
        <Dialog.Popup
          ref={placePopup}
          initialFocus={popup}
          finalFocus={finalFocus}
          className={clsx(
            "fixed inset-0 z-modal flex h-dvh flex-col overflow-hidden bg-panel pt-[env(safe-area-inset-top)] text-fg-soft outline-hidden select-text duration-300 ease-drawer data-ending-style:translate-y-full motion-reduce:transition-none md:inset-auto md:bottom-6 md:left-1/2 md:h-auto md:max-h-[calc(100dvh-3rem)] md:w-[min(72rem,calc(100vw-3rem))] md:-translate-x-1/2 md:rounded-panel md:border md:border-fg/10 md:pt-0 md:data-ending-style:translate-y-8 md:data-ending-style:opacity-0",
            morphFrom
              ? "transition-[translate,opacity,clip-path] [clip-path:inset(0_round_0)] data-starting-style:[clip-path:var(--morph-clip)]"
              : "transition-[translate,opacity] data-starting-style:translate-y-full md:data-starting-style:translate-y-8 md:data-starting-style:opacity-0",
          )}
        >
          <header className="flex h-14 shrink-0 items-center gap-1 border-b border-fg/10 pr-2 pl-4 md:pl-6">
            {view && view.depth > 1 && (
              <Button variant="icon" aria-label="Back" className="-ml-3" onClick={onBack}>
                <ChevronLeft aria-hidden="true"></ChevronLeft>
              </Button>
            )}
            <MentorIcon className="text-fg"></MentorIcon>
            <Dialog.Title
              ref={title}
              tabIndex={-1}
              className="ml-1 min-w-0 flex-1 truncate text-meta text-fg-soft outline-hidden"
            >
              {greeting}
            </Dialog.Title>
            <Button render={<Dialog.Close />} variant="icon" aria-label="Close" className="shrink-0">
              <X aria-hidden="true"></X>
            </Button>
          </header>

          {!view && placeholder && (
            <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain md:flex-[0_1_auto]">
              <Page>{placeholder}</Page>
            </div>
          )}

          {view && unit && (
            <div
              ref={scroller}
              className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain md:flex-[0_1_auto]"
            >
              <div ref={measured} className="relative">
                <AnimatePresence
                  initial={false}
                  mode="popLayout"
                  custom={{ step, reduce: reduceMotion }}
                  onExitComplete={() => {
                    fitting.current.swapping = false
                    scroller.current?.style.removeProperty("overflow-y")
                  }}
                >
                  <m.div
                    key={viewKey}
                    custom={{ step, reduce: reduceMotion }}
                    variants={slide}
                    initial="enter"
                    animate="centre"
                    exit="exit"
                    transition={{ duration: SLIDE_SECONDS, ease: EASE_DRAWER }}
                  >
                    <Page>
                      {detail ? (
                        <ExpressionExplanation detail={detail} label={name}></ExpressionExplanation>
                      ) : (
                        <div className="flex min-w-0 flex-col gap-1">
                          <p className="text-body font-medium text-fg">{name}</p>
                          <p className="text-body text-fg-muted">
                            {unit.enrich ? (
                              <span lang={LEARNER_LANGUAGE}>{unit.enrich.senseZh}</span>
                            ) : (
                              <>&ldquo;{unit.selectedText}&rdquo;</>
                            )}
                          </p>
                          {detailsFailed && <DetailsFailedNote></DetailsFailedNote>}
                        </div>
                      )}

                      {retryLinks && (
                        <p role="alert" className="text-meta text-fg-muted">
                          Couldn&rsquo;t load related expressions.{" "}
                          <Button variant="text" size="inline" onClick={retryLinks}>
                            Try again
                          </Button>
                        </p>
                      )}

                      {hasRelated && (
                        <RelatedExpressions
                          related={view.related}
                          wide={wide}
                          folded={folded}
                          placed={viewKey === null ? undefined : lanes.get(viewKey)}
                          reduceMotion={reduceMotion}
                          onFold={fold}
                          onPlace={place}
                          onPick={pick}
                        ></RelatedExpressions>
                      )}
                    </Page>
                  </m.div>
                </AnimatePresence>
              </div>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default ExpressionDialog
