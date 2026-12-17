"use client"

import { ChevronRight } from "lucide-react"
import Link from "next/link"

import TierChip from "@/components/TierChip"
import { MarkedSentence } from "@/components/caption-parts"
import { RELATION_LABELS, type Relation, type SavedBeforeItem } from "@/lib/learner-context"
import { unitHref } from "@/lib/unit-params"
import { useUnits } from "@/lib/units-sync"

import { LEARNER_LANGUAGE } from "../../../shared/language.ts"
import Section from "./Section"

const RELATION_COLOUR: Record<Relation, string> = {
  same_word: "text-learned",
  near: "text-success",
  confusable: "text-fresh",
}

const SavedBefore = ({ items }: { items: SavedBeforeItem[] }) => {
  const units = useUnits()
  const live = units.reach === "ok" ? new Set(units.rows.map(unit => unit.id)) : null
  const shown = live ? items.filter(item => live.has(item.unitId)) : items
  if (shown.length === 0) return null

  return (
    <Section title="Saved before">
      <ul className="flex flex-col">
        {shown.map(item => (
          <li key={item.unitId} className="border-t border-fg/10 first:border-t-0">
            <Link href={unitHref(item.unitId)} className="flex items-center gap-3 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium text-fg">{item.expression}</span>
                  <span className={`text-meta ${RELATION_COLOUR[item.relation]}`}>
                    {RELATION_LABELS[item.relation]}
                  </span>
                  {item.tier === "shaky" && <TierChip tier={item.tier}></TierChip>}
                </div>
                {item.senseZh && (
                  <p lang={LEARNER_LANGUAGE} className="text-meta text-fg-muted">
                    {item.senseZh}
                  </p>
                )}
                <p className="text-meta text-fg-soft">
                  <MarkedSentence text={item.sentenceText} selectedText={item.selectedText}></MarkedSentence>
                </p>
              </div>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-fg-muted"></ChevronRight>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  )
}

export default SavedBefore
