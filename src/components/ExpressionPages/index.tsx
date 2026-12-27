"use client"

import { Dialog } from "@base-ui/react/dialog"
import clsx from "clsx"
import { ChevronLeft, X } from "lucide-react"
import { AnimatePresence, type Variants, useIsPresent, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"

import {
  type ElementType,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import ExpressionExplanation, { DetailsFailedNote, ExplanationSkeleton } from "@/components/ExpressionExplanation"
import { useFolds } from "@/components/FoldCard"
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

const ROOT = "root"

export const ARRIVES = "animate-late-in motion-reduce:animate-none"
export const LEAVES = "transition-opacity duration-120 in-data-leaving:opacity-0 motion-reduce:transition-none"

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

export interface ExpressionPagesProps {
  stack: readonly ExpressionEntry[]
  units: readonly Unit[]
  links: LinkMap | undefined
  details: Record<string, ExpressionDetail> | undefined
  detailsFailed: boolean
  onPush: (entry: ExpressionEntry) => void
  onBack: () => void
  retryLinks?: (() => void) | null
  placeholder?: ReactNode
}

const ExpressionPages = ({
  open,
  stack,
  units,
  links,
  details,
  detailsFailed,
  detailsLoading = false,
  onPush,
  onBack,
  retryLinks = null,
  placeholder = null,
  root = null,
  titleAs: Title,
  onHeight,
}: ExpressionPagesProps & {
  open: boolean
  detailsLoading?: boolean
  root?: { title: string; body: ReactNode } | null
  titleAs: ElementType<{ ref?: Ref<HTMLHeadingElement>; tabIndex?: number; className?: string; children?: ReactNode }>
  onHeight?: (height: number, sliding: boolean) => void
}) => {
  const title = useRef<HTMLHeadingElement | null>(null)
  const header = useRef<HTMLElement | null>(null)
  const scroller = useRef<HTMLDivElement | null>(null)
  const top = stack.at(-1) ?? null
  const reduceMotion = useReducedMotion() ?? false
  const wide = useMediaQuery("(min-width: 48rem)", false)
  const [folded, fold] = useFolds<Relation>()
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
  const view = root && !top ? null : (current ?? shown)
  const layered = root !== null
  const rooted = layered && view === null

  const viewKey = view ? view.entry.unitId : rooted ? ROOT : null
  const depth = view ? view.depth : 0
  const [depthSeen, setDepthSeen] = useState(depth)
  const [step, setStep] = useState<Step>(1)
  if ((view || rooted) && depth !== depthSeen) {
    setStep(depth > depthSeen ? 1 : -1)
    setDepthSeen(depth)
  }

  const fitting = useRef({ wide, reduceMotion, swapping: false, onHeight })
  useEffect(() => {
    fitting.current.wide = wide
    fitting.current.reduceMotion = reduceMotion
    fitting.current.onHeight = onHeight
    if (!wide) scroller.current?.style.removeProperty("height")
  }, [wide, reduceMotion, onHeight])

  const lastKey = useRef<string | null>(null)
  useLayoutEffect(() => {
    const previous = lastKey.current
    lastKey.current = open ? viewKey : null
    if (!open || viewKey === null || previous === viewKey) return
    if (previous !== null) {
      fitting.current.swapping = true
      scroller.current?.scrollTo({ top: 0 })
    } else if (!layered) return
    title.current?.focus({ preventScroll: true })
  }, [viewKey, open, layered])

  const measured = useCallback((box: HTMLDivElement | null) => {
    if (!box) return
    const fit = () => {
      const frame = scroller.current
      if (!frame) return
      const { wide, reduceMotion, swapping, onHeight } = fitting.current
      if (!wide) return frame.style.removeProperty("height")
      const sliding = swapping && !reduceMotion
      if (sliding) frame.style.overflowY = "hidden"
      const height = box.getBoundingClientRect().height
      if (onHeight) return onHeight(height + (header.current?.offsetHeight ?? 0), sliding)
      frame.style.transition = sliding ? `height ${SLIDE_SECONDS * 1000}ms var(--ease-drawer)` : "none"
      frame.style.height = `${height}px`
    }
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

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
    <>
      <header ref={header} className="flex h-14 shrink-0 items-center gap-1 border-b border-fg/10 pr-2 pl-4 md:pl-6">
        {(layered || depth > 1) && (
          <Button
            variant="icon"
            aria-label="Back"
            className={clsx("-ml-3", layered && [ARRIVES, LEAVES])}
            onClick={onBack}
          >
            <ChevronLeft aria-hidden="true"></ChevronLeft>
          </Button>
        )}
        {!rooted && <MentorIcon className="text-fg"></MentorIcon>}
        <Title
          ref={title}
          tabIndex={-1}
          className={clsx(
            "ml-1 min-w-0 flex-1 truncate text-meta text-fg-soft outline-hidden",
            layered && [ARRIVES, LEAVES],
          )}
        >
          {rooted ? root.title : greeting}
        </Title>
        <Button render={<Dialog.Close />} variant="icon" aria-label="Close" className="shrink-0">
          <X aria-hidden="true"></X>
        </Button>
      </header>

      {!view && !rooted && placeholder && (
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain md:flex-[0_1_auto]">
          <Page>{placeholder}</Page>
        </div>
      )}

      {(view || rooted) && (
        <div
          ref={scroller}
          className={clsx(
            "relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain",
            !onHeight && "md:flex-[0_1_auto]",
          )}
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
                  {rooted && root.body}

                  {unit &&
                    (detail ? (
                      <ExpressionExplanation detail={detail} label={name}></ExpressionExplanation>
                    ) : detailsLoading ? (
                      <ExplanationSkeleton></ExplanationSkeleton>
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
                    ))}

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
    </>
  )
}

export default ExpressionPages
