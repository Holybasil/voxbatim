"use client"

import clsx from "clsx"
import { Bookmark, BookmarkPlus, CircleCheckBig, Diff, GraphHub, TextPen } from "lucide-react"
import { AnimatePresence, useReducedMotion } from "motion/react"
import * as m from "motion/react-m"

import { useEffect, useRef, useState } from "react"

import ExpressionExplanation from "@/components/ExpressionExplanation"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useSaveExpression } from "@/hooks/use-save-expression"
import { type CardSources, cardState, diffBase, expressionAt, expressionFor } from "@/lib/card-source"
import type { PlacedExpression } from "@/lib/sentence-analysis"
import type { DiffKind } from "@/lib/text-diff"
import type { ExpressionDetail } from "@/lib/unit-details"
import { type Unit, type UnitDraft } from "@/lib/units-store"

import { normalizeSelectedText } from "../../../shared/selection.ts"
import { AutoHeight, DiffText } from "./CardDiff"

export interface DiffTarget {
  source: string
  span: string
}

export interface CardControls {
  sources: CardSources
  diffing: DiffTarget | null
  updated: ReadonlySet<string>
  onDiff: (target: DiffTarget) => void
  onDiffShown: (card: HTMLElement) => void
  onView?: (unit: Unit, from: DOMRect) => void
  hasRelated?: (lemmaKey: string) => boolean
  onUpdate: (input: {
    draft: UnitDraft
    unit: Unit | undefined
    span: string
    source: string
    expression: PlacedExpression
    label: string
  }) => void
}

export const updatedKey = (source: string, span: string) => `${source}\u0000${span}`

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
}: {
  expression: PlacedExpression
  draftFor: (expression: PlacedExpression) => UnitDraft | null
  streaming?: boolean
  source?: string | null
  controls?: CardControls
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
  const updatedHere = state === "saved" && source !== null && !!controls?.updated.has(updatedKey(source, span))
  const mode =
    state === "superseded"
      ? null
      : state === "updatable" || state === "revision"
        ? "update"
        : updatedHere
          ? "check"
          : "bookmark"

  const found = source === null && unit && controls ? expressionFor(unit, controls.sources) : null
  const current: ExpressionDetail = found
    ? { ...found, lemma: unit?.enrich?.lemmaDisplay ?? expression.lemma }
    : expression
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
    .concat(fading ?? "", state === "superseded" ? "superseded" : "")
    .join("\u0001")

  const swap = {
    initial: HIDDEN,
    animate: SHOWN,
    exit: { ...HIDDEN, pointerEvents: "none" },
    transition: { duration: reduce ? 0 : 0.15, ease: "easeOut" },
  } as const

  return (
    <li ref={item} tabIndex={-1} className="flex gap-3 rounded-card bg-raised/60 p-4 outline-hidden">
      <AutoHeight
        className="min-w-0 flex-1"
        contentKey={contentKey}
        onSettled={target ? () => item.current && controls?.onDiffShown(item.current) : undefined}
      >
        <ExpressionExplanation
          detail={drawn ? drawn.from : current}
          label={label}
          summary={state === "superseded" ? "Updated below" : undefined}
          diffWith={
            drawn
              ? { to: drawn.to, render: (from, to) => <DiffText from={from} to={to} fading={fading}></DiffText> }
              : undefined
          }
        ></ExpressionExplanation>
      </AutoHeight>
      {!draft && !streaming && source === null && <div aria-hidden="true" className="size-11 shrink-0"></div>}
      {(draft || streaming) && (
        <div className="grid shrink-0 justify-items-end self-start *:col-start-1 *:row-start-1">
          <AnimatePresence initial={false}>
            {mode === "update" && draft && source !== null && controls && (
              <m.div key="update" {...swap} className="flex flex-col items-end gap-1">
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
            {mode === "check" && (
              <m.span
                key="check"
                {...swap}
                role="img"
                aria-label="Updated"
                className="flex size-11 items-center justify-center text-success"
              >
                <CircleCheckBig aria-hidden="true" className="size-5"></CircleCheckBig>
              </m.span>
            )}
            {mode === "bookmark" && (
              <m.div key="bookmark" {...swap} className="flex">
                <Button
                  variant="icon"
                  disabled={!draft}
                  aria-label={state === "saved" ? `Remove “${label}” from saved` : `Save “${label}”`}
                  onClick={() => {
                    if (!draft) return
                    if (controls && cardState(undefined, source, controls.sources, expression.span) === "revision")
                      item.current?.focus({ preventScroll: true })
                    toggleSaved({ ...draft, contentSource: source ?? "" }, label)
                  }}
                >
                  <Bookmark className={clsx(state === "saved" && "fill-current")}></Bookmark>
                </Button>
                {state === "saved" && unit && controls?.onView ? (
                  <Button
                    variant="icon"
                    aria-label={`Open “${label}”`}
                    aria-haspopup="dialog"
                    disabled={!unit.enrich || !controls.hasRelated?.(unit.enrich.lemmaKey)}
                    onClick={() => {
                      if (item.current) controls.onView?.(unit, item.current.getBoundingClientRect())
                    }}
                  >
                    <GraphHub></GraphHub>
                  </Button>
                ) : (
                  source === null && controls?.onView && <span aria-hidden="true" className="size-11"></span>
                )}
              </m.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </li>
  )
}

export default ExpressionCard
