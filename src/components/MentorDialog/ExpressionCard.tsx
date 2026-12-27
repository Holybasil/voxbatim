"use client"

import clsx from "clsx"
import { ArrowDown, ArrowLeft, BookMarked, Bookmark, BookmarkPlus, Diff, LoaderCircle, TextPen } from "lucide-react"
import { AnimatePresence, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"

import { useEffect, useRef, useState } from "react"

import ExpressionExplanation from "@/components/ExpressionExplanation"
import { CountBadge } from "@/components/FoldCard"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useSaveExpression } from "@/hooks/use-save-expression"
import { type CardSources, cardState, diffBase, expressionAt, expressionFor, jumpSource } from "@/lib/card-source"
import { savedBeforeCount } from "@/lib/saved-before"
import type { PlacedExpression } from "@/lib/sentence-analysis"
import type { DiffKind } from "@/lib/text-diff"
import type { ExpressionDetail } from "@/lib/unit-details"
import { type Unit, type UnitDraft } from "@/lib/units-store"

import { normalizeSelectedText } from "../../../shared/selection.ts"
import { AutoHeight, DiffText } from "./CardDiff"
import type { SavedBeforeControls } from "./SavedBefore"

export interface DiffTarget {
  source: string
  span: string
}

export interface CardControls {
  sources: CardSources
  diffing: DiffTarget | null
  nudged: string | null
  onDiff: (target: DiffTarget) => void
  onDiffShown: (card: HTMLElement) => void
  onJump: (span: string) => void
  onNudged: () => void
  onUpdate: (input: {
    draft: UnitDraft
    unit: Unit | undefined
    span: string
    source: string
    expression: PlacedExpression
    label: string
  }) => void
}

export const cardKey = (source: string, span: string) => `${source}\u0000${span}`

export const cardIn = (pane: HTMLElement, source: string, span: string) =>
  [...pane.querySelectorAll<HTMLElement>("li[data-span]")].find(
    item => (item.dataset.source ?? "") === source && item.dataset.span === span,
  )

const FIELDS = ["lemma", "sense_zh", "note_zh", "example_en", "example_zh"] as const

const sameContent = (a: ExpressionDetail, b: ExpressionDetail) => FIELDS.every(field => a[field] === b[field])

const HIDDEN = { opacity: 0, scale: 0.9, filter: "blur(2px)" }
const SHOWN = { opacity: 1, scale: 1, filter: "blur(0px)" }

const ExpressionCard = ({
  expression,
  draftFor,
  streaming = false,
  source = null,
  controls,
  savedBefore,
}: {
  expression: PlacedExpression
  draftFor: (expression: PlacedExpression) => UnitDraft | null
  streaming?: boolean
  source?: string | null
  controls?: CardControls
  savedBefore?: SavedBeforeControls
}) => {
  const { savedUnitFor, toggleSaved } = useSaveExpression()
  const reduce = useReducedMotion()
  const item = useRef<HTMLLIElement | null>(null)
  const draft = streaming ? null : draftFor(expression)
  const unit = draft ? savedUnitFor(draft) : undefined
  const label = expression.span
  const span = unit?.selectedText ?? normalizeSelectedText(expression.span)

  const state = !draft
    ? "unsaved"
    : controls
      ? cardState(unit, source, controls.sources, expression.span)
      : unit
        ? "saved"
        : "unsaved"
  const folded = state === "superseded" || state === "synced"
  const mode = folded ? "jump" : state === "updatable" || state === "revision" ? "update" : "bookmark"
  const jumpsLeft = folded && !!controls && jumpSource(unit, controls.sources, span) === ""

  const found = source === null && unit && controls ? expressionFor(unit, controls.sources) : null
  const current: ExpressionDetail = found
    ? { ...found, lemma: unit?.enrich?.lemmaDisplay ?? expression.lemma }
    : expression

  const before = savedBefore?.found?.get(expression.span) ?? null
  const beforeCount = before ? savedBeforeCount(before) : 0

  const diffing = controls?.diffing ?? null
  const host =
    controls && diffing && diffing.span === span ? diffBase(unit, diffing.source, controls.sources, span) : null
  const target =
    controls && diffing && host !== null && host === (source ?? "")
      ? expressionAt(controls.sources, diffing.source, span)
      : null
  const pressed = source !== null && diffing?.source === source && diffing.span === span

  const [drawn, setDrawn] = useState<{ from: ExpressionDetail; to: ExpressionDetail } | null>(null)
  const [fading, setFading] = useState<DiffKind | null>(null)
  if (target && (!drawn || fading || !sameContent(drawn.to, target) || !sameContent(drawn.from, current))) {
    setDrawn({ from: current, to: target })
    setFading(null)
  } else if (!target && drawn && !fading) {
    setFading(sameContent(current, drawn.to) ? "removed" : "added")
  }

  useEffect(() => {
    if (!fading) return
    const timer = setTimeout(
      () => {
        setDrawn(null)
        setFading(null)
      },
      reduce ? 0 : 120,
    )
    return () => clearTimeout(timer)
  }, [fading, reduce])

  const contentKey = [drawn?.from, drawn?.to, current]
    .map(detail => (detail ? FIELDS.map(field => detail[field]).join("\u0000") : ""))
    .concat(fading ?? "", folded ? state : "")
    .join("\u0001")

  const swap = {
    initial: HIDDEN,
    animate: SHOWN,
    exit: { ...HIDDEN, pointerEvents: "none" },
    transition: { duration: reduce ? 0 : 0.15, ease: "easeOut" },
  } as const

  return (
    <li
      ref={item}
      tabIndex={-1}
      data-source={source ?? undefined}
      data-span={span}
      onClick={
        folded
          ? () => {
              if (document.getSelection()?.isCollapsed !== false) controls?.onJump(span)
            }
          : undefined
      }
      onAnimationEnd={event => {
        if (event.target === event.currentTarget) controls?.onNudged()
      }}
      className={clsx(
        "rounded-card bg-raised/60 p-4 outline-hidden",
        folded && "cursor-pointer",
        controls?.nudged === cardKey(source ?? "", span) && "animate-nudge motion-reduce:animate-none",
      )}
    >
      <AutoHeight
        contentKey={contentKey}
        onSettled={target ? () => item.current && controls?.onDiffShown(item.current) : undefined}
      >
        <div className={clsx("flex", folded ? "gap-3" : "flex-col gap-4")}>
          <ExpressionExplanation
            detail={drawn ? drawn.from : current}
            label={label}
            summary={state === "synced" ? "Synced to Worth learning" : folded ? "Older version" : undefined}
            headHidden={savedBefore?.lifted === span}
            diffWith={
              drawn
                ? { to: drawn.to, render: (from, to) => <DiffText from={from} to={to} fading={fading}></DiffText> }
                : undefined
            }
          ></ExpressionExplanation>
          {folded && (
            <Button
              variant="icon"
              aria-label={jumpsLeft ? `Go to “${label}” in Worth learning` : `Go to the newest “${label}”`}
              className="shrink-0"
              onClick={event => {
                event.stopPropagation()
                controls?.onJump(span)
              }}
            >
              {jumpsLeft ? <ArrowLeft></ArrowLeft> : <ArrowDown></ArrowDown>}
            </Button>
          )}
          {!folded && (draft || streaming || before || savedBefore?.waiting || savedBefore?.onRetry) && (
            <div className="flex min-h-9 items-center gap-2">
              {savedBefore?.waiting && (
                <Button variant="text" size="sm" className="-ml-3" disabled>
                  <LoaderCircle aria-hidden="true" className="size-4 animate-spin"></LoaderCircle>
                  Saved before
                </Button>
              )}
              {savedBefore?.onRetry && (
                <p className="flex items-center text-label text-fg-muted">
                  Server error,
                  <Button
                    variant="text"
                    size="sm"
                    className="px-1"
                    onClick={() => {
                      item.current?.focus({ preventScroll: true })
                      savedBefore.onRetry?.()
                    }}
                  >
                    Retry
                  </Button>
                </p>
              )}
              {before && beforeCount > 0 && (
                <Button
                  variant="text"
                  size="sm"
                  className="-ml-3"
                  aria-haspopup="dialog"
                  data-saved-before=""
                  onClick={() => savedBefore?.onOpen({ span, label, detail: current })}
                >
                  <BookMarked aria-hidden="true" className="size-4"></BookMarked>
                  Saved before
                  <CountBadge count={beforeCount}></CountBadge>
                </Button>
              )}
              {before && beforeCount === 0 && <p className="text-label text-fg-muted">Nothing saved before</p>}
              {(draft || streaming) && (
                <div className="ml-auto grid items-center justify-items-end *:col-start-1 *:row-start-1">
                  <AnimatePresence initial={false}>
                    {mode === "update" && draft && source !== null && controls && (
                      <m.div key="update" {...swap} className="flex items-center gap-2">
                        <Button
                          size="sm"
                          aria-label={unit ? `Update “${label}”` : `Update and save “${label}”`}
                          onClick={() => {
                            item.current?.focus({ preventScroll: true })
                            controls.onUpdate({ draft, unit, span, source, expression, label })
                          }}
                        >
                          {unit ? (
                            <TextPen className="size-4" aria-hidden="true"></TextPen>
                          ) : (
                            <BookmarkPlus className="size-4" aria-hidden="true"></BookmarkPlus>
                          )}
                          Update
                        </Button>
                        <Switch
                          aria-label={`Diff “${label}”`}
                          checked={pressed}
                          onCheckedChange={() => controls.onDiff({ source, span })}
                        >
                          <Diff className="size-3" aria-hidden="true"></Diff>
                        </Switch>
                      </m.div>
                    )}
                    {mode === "bookmark" && (
                      <m.div key="bookmark" {...swap} className="flex">
                        <Button
                          variant="icon"
                          size="sm"
                          disabled={!draft}
                          aria-label={state === "saved" ? `Remove “${label}” from saved` : `Save “${label}”`}
                          onClick={() => {
                            if (!draft) return
                            if (
                              controls &&
                              cardState(undefined, source, controls.sources, expression.span) === "revision"
                            )
                              item.current?.focus({ preventScroll: true })
                            toggleSaved({ ...draft, contentSource: source ?? "" }, label)
                          }}
                        >
                          <Bookmark className={clsx("size-4", state === "saved" && "fill-current")}></Bookmark>
                        </Button>
                      </m.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
          )}
        </div>
      </AutoHeight>
    </li>
  )
}

export default ExpressionCard
