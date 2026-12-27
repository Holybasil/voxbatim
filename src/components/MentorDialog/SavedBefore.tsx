"use client"

import { useQuery } from "@tanstack/react-query"
import clsx from "clsx"
import { Bookmark, ChevronRight, type LucideIcon } from "lucide-react"
import { AnimatePresence, usePresence, useReducedMotion } from "motion/react"

import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import ExpressionExplanation from "@/components/ExpressionExplanation"
import ExpressionPages, { ARRIVES, LEAVES } from "@/components/ExpressionPages"
import { KINDS } from "@/components/ExpressionPages/RelatedExpressions"
import FoldCard, { FoldTitle, useFolds } from "@/components/FoldCard"
import FoldLanes from "@/components/FoldLanes"
import { MarkedSentence } from "@/components/caption-parts"
import { useMediaQuery } from "@/hooks/use-media-query"
import { linksQuery } from "@/lib/links-sync"
import { SLIDE_SECONDS } from "@/lib/motion"
import { type ExpressionEntry, type PlacedLanes, entryOf, visibleStack } from "@/lib/related-expressions"
import {
  SAVED_BEFORE_KINDS,
  type SavedBefore,
  type SavedBeforeItem,
  type SavedBeforeKind,
  keepOnce,
  savedBeforeOf,
} from "@/lib/saved-before"
import type { ExpressionDetail } from "@/lib/unit-details"
import { useUnitDetails } from "@/lib/unit-details-sync"
import type { Unit } from "@/lib/units-store"
import { pullUnits, reachOfError, useUnits } from "@/lib/units-sync"
import { useNotices } from "@/stores/notices"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import { cardIn } from "./ExpressionCard"

export interface SavedBeforeCard {
  span: string
  label: string
  detail: ExpressionDetail
}

export interface SavedBeforeControls {
  found: ReadonlyMap<string, SavedBefore | null> | null
  waiting: boolean
  onRetry: (() => void) | null
  lifted: string | null
  onOpen: (card: SavedBeforeCard) => void
}

interface OpenSaves {
  card: SavedBeforeCard
  found: SavedBefore
}

const useKnownLinks = () =>
  useQuery({
    ...linksQuery,
    staleTime: Infinity,
    retry: (failures, error) => failures < 1 && reachOfError(error) === "unreachable",
  })

export const useSavedBefore = (
  slug: string,
  sentenceText: string,
  cards: readonly { span: string; lemmaKey: string; lemma: string }[],
) => {
  const { rows, reach } = useUnits()
  const { data: links, error, refetch } = useKnownLinks()
  const offline = useNotices(state => state.offline)
  const [retrying, setRetrying] = useState(false)
  const find = useMemo(() => {
    if (reach !== "ok" || !links) return null
    const known = new Map<string, SavedBefore>()
    return (lemmaKey: string, lemma: string) => {
      const key = `${lemmaKey}\u0000${lemma}`
      const found = known.get(key) ?? savedBeforeOf({ lemmaKey, lemma }, { slug, sentenceText }, rows, links)
      known.set(key, found)
      return found
    }
  }, [rows, reach, links, slug, sentenceText])
  const failure = reach === "ok" ? error && reachOfError(error) : reach
  const failed = !find && failure === "unreachable"
  const retry = () => {
    setRetrying(true)
    void Promise.all([reach === "unreachable" && pullUnits(), !links && error && refetch()]).finally(() =>
      setRetrying(false),
    )
  }
  const retryOnline = useEffectEvent(retry)
  useEffect(() => {
    if (!failed) return
    return useNotices.subscribe((state, before) => {
      if (before.offline && !state.offline) retryOnline()
    })
  }, [failed])

  if (!find) {
    const waiting = retrying || failure === null || (offline && failure !== "signed-out")
    return { found: null, waiting, onRetry: failed && !waiting ? retry : null }
  }
  const named = cards.filter(card => card.lemmaKey !== "")
  const kept = keepOnce(named.map(({ lemmaKey, lemma }) => ({ lemmaKey, found: find(lemmaKey, lemma) })))
  return { found: new Map(named.map((card, i) => [card.span, kept[i]])), waiting: false, onRetry: null }
}

const BLOCKS: Record<SavedBeforeKind, { name: string; hint: string; icon: LucideIcon; disc: string }> = {
  same: { name: "Same word", hint: "From another line.", icon: Bookmark, disc: "bg-learned/15 text-learned" },
  confusable: KINDS.confusable,
  near: KINDS.near,
}

const Saves = ({ items, onPick }: { items: SavedBeforeItem[]; onPick: (unit: Unit) => void }) => (
  <ul className="flex flex-col gap-4">
    {items.map(({ unit, title }) => (
      <li key={unit.id}>
        <button
          type="button"
          onClick={() => onPick(unit)}
          className="flex w-full items-center gap-3 text-left outline-hidden"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-body font-medium text-fg">{title}</span>
            {unit.enrich?.senseZh && (
              <span lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
                {unit.enrich.senseZh}
              </span>
            )}
            <span className="text-meta text-fg-soft">
              <MarkedSentence text={unit.sentenceText} selectedText={unit.selectedText}></MarkedSentence>
            </span>
          </span>
          <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-fg-muted"></ChevronRight>
        </button>
      </li>
    ))}
  </ul>
)

const SavedBeforePages = ({
  under,
  card,
  found,
  open,
  onBack,
  onHeight,
}: {
  under: RefObject<HTMLDivElement | null>
  card: SavedBeforeCard
  found: SavedBefore
  open: boolean
  onBack: () => void
  onHeight?: (height: number | null, sliding: boolean) => void
}) => {
  const { rows } = useUnits()
  const links = useKnownLinks().data
  const details = useUnitDetails()
  const reduceMotion = useReducedMotion() ?? false
  const wide = useMediaQuery("(min-width: 48rem)", false)
  const [present, remove] = usePresence()
  const layer = useRef<HTMLDivElement | null>(null)
  const head = useRef<HTMLDivElement | null>(null)
  const height = useRef<number | null>(null)
  const [stack, setStack] = useState<readonly ExpressionEntry[]>([])
  const [moved, setMoved] = useState(false)
  const [folded, fold] = useFolds<SavedBeforeKind>()
  const [placed, setPlaced] = useState<PlacedLanes<SavedBeforeKind>>()
  const visible = useMemo(() => visibleStack(stack, rows), [stack, rows])
  const kinds = useMemo(() => SAVED_BEFORE_KINDS.filter(kind => found[kind].length > 0), [found])
  const push = (entry: ExpressionEntry) => {
    setMoved(true)
    setStack([...visible, entry])
  }

  useLayoutEffect(() => {
    const from = under.current && cardIn(under.current, "", card.span)?.querySelector("[data-head]")
    if (!under.current || !from || !layer.current || !head.current) return
    const [base, start, over, end] = [under.current, from, layer.current, head.current].map(element =>
      element.getBoundingClientRect(),
    )
    const x = start.left - base.left - (end.left - over.left)
    const y = start.top - base.top - (end.top - over.top)
    head.current.style.setProperty("--travel", `${x}px ${y}px`)
  }, [under, card.span, present])

  useLayoutEffect(() => {
    if (!present) onHeight?.(null, true)
    else if (height.current !== null) {
      onHeight?.(height.current, true)
      layer.current?.querySelector("h2")?.focus({ preventScroll: true })
    }
  }, [present, onHeight])

  useEffect(() => {
    if (present) return
    const timer = setTimeout(remove, reduceMotion ? 0 : SLIDE_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [present, remove, reduceMotion])

  const body = (
    <>
      <div ref={head}>
        <div
          className={clsx(
            "transition-[translate] duration-300 ease-drawer in-data-leaving:[translate:var(--travel)] motion-reduce:animate-none motion-reduce:transition-none",
            !moved && "animate-travel-in",
          )}
        >
          <ExpressionExplanation detail={card.detail} label={card.label} headOnly></ExpressionExplanation>
        </div>
      </div>
      <div className={clsx(LEAVES, !moved && ARRIVES)}>
        <FoldLanes
          present={kinds}
          sizes={kinds.map(kind => found[kind].length)}
          shape={kinds.map(kind => `${kind}:${found[kind].map(item => item.unit.id).join(",")}`).join("|")}
          wide={wide}
          placed={placed}
          onPlace={setPlaced}
        >
          {kind => (
            <FoldCard
              key={kind}
              data-relation={kind}
              icon={BLOCKS[kind].icon}
              disc={BLOCKS[kind].disc}
              title={
                <FoldTitle name={BLOCKS[kind].name} open={!folded.has(kind)} count={found[kind].length}></FoldTitle>
              }
              hint={BLOCKS[kind].hint}
              open={!folded.has(kind)}
              reduceMotion={reduceMotion}
              onToggle={() => fold(kind)}
            >
              <Saves items={found[kind]} onPick={unit => push(entryOf(unit))}></Saves>
            </FoldCard>
          )}
        </FoldLanes>
      </div>
    </>
  )

  return (
    <div
      ref={layer}
      data-leaving={present ? undefined : ""}
      inert={!present}
      className="absolute inset-0 flex flex-col"
    >
      <ExpressionPages
        open={open}
        stack={visible}
        units={rows}
        links={links}
        details={details.data}
        detailsFailed={details.isError || details.isPaused}
        detailsLoading={details.isLoading}
        onPush={push}
        onBack={() => (visible.length > 0 ? setStack(visible.slice(0, -1)) : onBack())}
        root={{ title: "Saved before", body }}
        titleAs="h2"
        onHeight={
          onHeight &&
          ((next, sliding) => {
            if (!present) return
            height.current = next
            onHeight(next, sliding)
          })
        }
      ></ExpressionPages>
    </div>
  )
}

export const SavesOver = ({
  saves,
  open,
  onBack,
  onHeight,
  onUncovered,
  className,
  children,
}: {
  saves: OpenSaves | null
  open: boolean
  onBack: () => void
  onHeight?: (height: number | null, sliding: boolean) => void
  onUncovered: () => void
  className: string
  children: ReactNode
}) => {
  const under = useRef<HTMLDivElement | null>(null)
  const [covered, setCovered] = useState(false)
  if (saves && !covered) setCovered(true)

  const span = saves?.card.span ?? null
  const opened = useRef(span)
  useEffect(() => {
    if (span === null && opened.current !== null && under.current) {
      const button = cardIn(under.current, "", opened.current)?.querySelector<HTMLElement>("[data-saved-before]")
      button?.focus({ preventScroll: true })
    }
    opened.current = span
  }, [span])

  return (
    <>
      <div
        ref={under}
        inert={saves !== null}
        data-covered={covered ? "" : undefined}
        className={clsx(
          "transition-opacity duration-105 motion-reduce:transition-none",
          saves ? "opacity-0" : covered && "delay-195",
          className,
        )}
      >
        {children}
      </div>
      <AnimatePresence
        onExitComplete={() => {
          setCovered(false)
          onUncovered()
        }}
      >
        {saves && (
          <SavedBeforePages
            key="saves"
            under={under}
            {...saves}
            open={open}
            onBack={onBack}
            onHeight={onHeight}
          ></SavedBeforePages>
        )}
      </AnimatePresence>
    </>
  )
}
