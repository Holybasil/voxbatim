"use client"

import { ArrowLeftRight, EqualApproximately, type LucideIcon, Shell, Waypoints } from "lucide-react"

import { useMemo } from "react"

import FoldCard, { CountBadge, FoldTitle } from "@/components/FoldCard"
import FoldLanes from "@/components/FoldLanes"
import type { Relation } from "@/lib/expression-links"
import {
  type PlacedLanes,
  type Related,
  type RelatedLemma,
  presentRelations,
  relatedCount,
  relatedShape,
} from "@/lib/related-expressions"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"

export const KINDS: Record<Relation, { name: string; hint: string; icon: LucideIcon; disc: string }> = {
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
      title={<FoldTitle name={kind.name} open={open} count={items.length}></FoldTitle>}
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
  const present = useMemo(() => presentRelations(related), [related])

  return (
    <section className="flex flex-col gap-4">
      <h2 className="flex items-center gap-2 text-body font-medium text-fg">
        Related expressions
        <CountBadge count={relatedCount(related)}></CountBadge>
      </h2>
      <FoldLanes
        present={present}
        sizes={present.map(relation => related[relation].length)}
        shape={relatedShape(related, present)}
        wide={wide}
        placed={placed}
        onPlace={onPlace}
      >
        {relation => (
          <Block
            key={relation}
            relation={relation}
            items={related[relation]}
            open={!folded.has(relation)}
            reduceMotion={reduceMotion}
            onFold={onFold}
            onPick={onPick}
          ></Block>
        )}
      </FoldLanes>
    </section>
  )
}

export default RelatedExpressions
