import clsx from "clsx"

import type { CaptionPart } from "@/lib/caption-words"
import { markParts } from "@/lib/marked-caption"

export const SAVED_MARK =
  "bg-transparent text-inherit underline decoration-highlight/70 decoration-[0.25em] underline-offset-[-0.04em] [text-decoration-skip-ink:none]"

export const renderParts = (parts: CaptionPart[]) =>
  parts.map((part, i) =>
    part.spoken === null ? (
      part.text
    ) : (
      <span key={i} className={clsx("transition-colors duration-75", !part.spoken && "text-fg-muted")}>
        {part.text}
      </span>
    ),
  )

export const MarkedSentence = ({ text, selectedText }: { text: string; selectedText: string | null }) =>
  markParts([{ text, spoken: null }], selectedText).map((run, runIndex) =>
    run.marked ? (
      <mark key={runIndex} className={SAVED_MARK}>
        {run.parts.map(part => part.text)}
      </mark>
    ) : (
      <span key={runIndex}>{run.parts.map(part => part.text)}</span>
    ),
  )
