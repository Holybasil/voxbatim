import clsx from "clsx"

import type { CaptionPart } from "@/lib/caption-words"

const wordClass = (spoken: boolean | null) =>
  spoken === null ? undefined : clsx("transition-colors duration-75", spoken ? "text-fg" : "text-fg-muted")

export const renderPart = (part: CaptionPart, key: number) => {
  const className = wordClass(part.spoken)
  return className ? (
    <span key={key} className={className}>
      {part.text}
    </span>
  ) : (
    part.text
  )
}
