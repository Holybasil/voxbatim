"use client"

import { Popover } from "@base-ui/react/popover"
import clsx from "clsx"
import { Headphones, MessagesCircle, Trash2 } from "lucide-react"

import { memo, useEffect, useRef } from "react"

import ConfirmPopup from "@/components/ConfirmPopup"
import EpisodeLink from "@/components/EpisodeLink"
import { MarkedSentence } from "@/components/caption-parts"
import { Button } from "@/components/ui/button"
import { loadEpisodeAssets } from "@/lib/episode-assets"
import { sentenceHref } from "@/lib/episode-intent"
import { type SavedGroup, describeLineRemoval, expressionName } from "@/lib/saved-groups"
import type { Unit } from "@/lib/units-store"

import { LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"

interface SavedCardProps {
  group: SavedGroup
  episodeName: string
  markedId: string | null
  onOpenMentor: (group: SavedGroup) => void
  onOpenExpression: (unit: Unit) => void
  onRemove: (units: Unit[]) => void
}

const SavedCard = memo(function SavedCard({
  group,
  episodeName,
  markedId,
  onOpenMentor,
  onOpenExpression,
  onRemove,
}: SavedCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const marked = group.expressions.find(expression => expression.id === markedId) ?? null

  useEffect(() => {
    const node = cardRef.current
    if (!node) return
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      void loadEpisodeAssets(group.slug)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [group.slug])

  const cardUnits = group.sentence ? [group.sentence, ...group.expressions] : group.expressions

  return (
    <div ref={cardRef} data-card={group.key} className="flex flex-col rounded-card bg-scrim/30 p-4">
      <p className="text-sentence text-fg-soft">
        <MarkedSentence text={group.sentenceText} selectedText={marked?.selectedText ?? null}></MarkedSentence>
      </p>

      {group.sentenceZh && (
        <p lang={LEARNER_LANGUAGE} className="mt-3 text-body text-fg-muted">
          {group.sentenceZh}
        </p>
      )}

      {group.expressions.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-fg/10 pt-4">
          {group.expressions.map(expression => {
            const pressed = expression.id === markedId
            return (
              <button
                key={expression.id}
                type="button"
                data-expression-chip={expression.id}
                aria-haspopup="dialog"
                onClick={() => onOpenExpression(expression)}
                className={clsx(
                  "min-h-9 rounded-full px-3 text-meta font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus",
                  pressed ? "bg-highlight text-on-highlight" : "bg-fg/10 text-fg hover:bg-fg/15",
                )}
              >
                {expressionName(expression)}
              </button>
            )
          })}
        </div>
      )}

      <div className="mt-auto flex items-center gap-2 pt-4">
        <span className="mr-auto min-w-0 truncate text-meta text-fg-muted">{episodeName}</span>

        <Button
          variant="icon"
          size="sm"
          data-mentor-trigger={group.key}
          aria-haspopup="dialog"
          aria-label={`Open the mentor on “${group.sentenceText}”`}
          onClick={() => onOpenMentor(group)}
        >
          <MessagesCircle className="size-4"></MessagesCircle>
        </Button>

        <Button
          render={<EpisodeLink href={sentenceHref(group.slug, group.sentenceText)} />}
          variant="icon"
          size="sm"
          aria-label={`Open “${group.sentenceText}” in the episode`}
        >
          <Headphones className="size-4"></Headphones>
        </Button>

        <Popover.Root>
          <Button
            render={<Popover.Trigger></Popover.Trigger>}
            variant="icon"
            size="sm"
            aria-label={
              group.expressions.length
                ? `Remove “${group.sentenceText}” and the ${group.expressions.length} expressions saved from it`
                : `Remove “${group.sentenceText}”`
            }
          >
            <Trash2 className="size-4"></Trash2>
          </Button>
          <ConfirmPopup
            {...describeLineRemoval(cardUnits)}
            keepLabel="Keep it"
            confirmLabel="Remove"
            onConfirm={() => onRemove(cardUnits)}
          ></ConfirmPopup>
        </Popover.Root>
      </div>
    </div>
  )
})

export default SavedCard
