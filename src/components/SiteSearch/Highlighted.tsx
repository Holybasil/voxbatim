import type { ReactNode } from "react"

import type { Range } from "@/lib/site-search"

const Highlighted = ({ text, ranges }: { text: string; ranges: readonly Range[] }) => {
  if (!ranges.length) return <>{text}</>
  const parts: ReactNode[] = []
  let at = 0
  for (const [start, end] of ranges) {
    if (start > at) parts.push(text.slice(at, start))
    parts.push(
      <mark key={start} className="rounded-mark bg-highlight/30 text-fg">
        {text.slice(start, end)}
      </mark>,
    )
    at = end
  }
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

export default Highlighted
