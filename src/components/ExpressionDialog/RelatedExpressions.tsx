"use client"

import { ArrowLeftRight, EqualApproximately, type LucideIcon, Shell, Waypoints } from "lucide-react"

import { useLayoutEffect, useMemo, useRef } from "react"

import FoldCard, { CountBadge } from "@/components/FoldCard"
import type { Relation } from "@/lib/expression-links"
import {
  type PlacedLanes,
  type Related,
  type RelatedLemma,
  intoLanes,
  presentRelations,
  relatedCount,
  relatedLanes,
  relatedShape,
} from "@/lib/related-expressions"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"

const KINDS: Record<Relation, { name: string; hint: string; icon: LucideIcon; disc: string }> = {
  near: {
    name: "Similar meaning",
    hint: "Often interchangeable.",
    icon: EqualApproximately,
    disc: "bg-success/15 text-success",
  },
  related: {
    name: "Related idea",
    hint: "Same context, not interchangeable.",
    icon: Waypoints,
    disc: "bg-fg/15 text-fg",
  },
  confusable: {
    name: "Easy to mix up",
    hint: "Look alike, mean different things.",
    icon: Shell,
    disc: "bg-fresh/15 text-fresh",
  },
  contrast: {
    name: "Contrast",
    hint: "Opposite or contrasting meaning.",
    icon: ArrowLeftRight,
    disc: "bg-caution/15 text-caution",
  },
}

interface BlockProps {
  relation: Relation
  items: RelatedLemma[]
  open: boolean
  reduceMotion: boolean
  onFold: (relation: Relation) => void
  onPick: (item: RelatedLemma, relation: Relation) => void
}

const Block = ({ relation, items, open, reduceMotion, onFold, onPick }: BlockProps) => {
  const kind = KINDS[relation]
  return (
    <FoldCard
      data-relation={relation}
      icon={kind.icon}
      disc={kind.disc}
      title={
        <>
          {kind.name}
          {!open && (
            <span className="text-meta font-normal text-fg-muted">
              {" · "}
              <span className="font-num">{items.length}</span>
            </span>
          )}
        </>
      }
      hint={kind.hint}
      open={open}
      reduceMotion={reduceMotion}
      onToggle={() => onFold(relation)}
    >
      <ul className="flex flex-col gap-4">
        {items.map(item => (
          <li key={item.lemmaKey}>
            <button
              type="button"
              onClick={() => onPick(item, relation)}
              className="group grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-4 text-left outline-hidden"
            >
              <span className="inline-flex min-h-9 items-center rounded-full bg-raised px-3 text-meta font-medium text-fg transition-colors group-hover:bg-fg/15">
                {item.label}
              </span>
              {item.note && (
                <span lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
                  {item.note}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </FoldCard>
  )
}

const RelatedExpressions = ({
  related,
  wide,
  folded,
  placed,
  reduceMotion,
  onFold,
  onPlace,
  onPick,
}: {
  related: Related
  wide: boolean
  folded: ReadonlySet<Relation>
  placed: PlacedLanes | undefined
  reduceMotion: boolean
  onFold: (relation: Relation) => void
  onPlace: (placed: PlacedLanes) => void
  onPick: (item: RelatedLemma, relation: Relation) => void
}) => {
  const row = useRef<HTMLDivElement>(null)
  const present = useMemo(() => presentRelations(related), [related])
  const shape = relatedShape(related, present)
  const stored = placed?.shape === shape

  useLayoutEffect(() => {
    const box = row.current
    if (!wide || !box || stored) return
    const cards = [...box.querySelectorAll<HTMLElement>("[data-relation]")]
    const heights = present.map(relation => cards.find(card => card.dataset.relation === relation)!.offsetHeight)
    onPlace({ shape, lanes: intoLanes(present, heights, parseFloat(getComputedStyle(box).columnGap) || 0) })
  }, [wide, present, shape, stored, onPlace])

  const lanes = relatedLanes(related, present, shape, wide, placed)

  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex items-center gap-2 text-body font-medium text-fg">
        Related expressions
        <CountBadge count={relatedCount(related)}></CountBadge>
      </h2>
      <div ref={row} className="flex items-start gap-3">
        {lanes.map((lane, index) => (
          <div key={index} className="flex min-w-0 flex-1 flex-col gap-3">
            {lane.map(relation => (
              <Block
                key={relation}
                relation={relation}
                items={related[relation]}
                open={!folded.has(relation)}
                reduceMotion={reduceMotion}
                onFold={onFold}
                onPick={onPick}
              ></Block>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}

export default RelatedExpressions
