import { Headphones } from "lucide-react"

import { type ListenedFacts, listened } from "@/lib/listening"

const ListenedLine = (facts: ListenedFacts) => {
  const line = listened(facts)
  if (!line) return null
  return (
    <p data-listened className="flex items-center gap-1 text-meta text-fg-muted">
      <span className="flex items-center gap-2">
        <Headphones className="size-4 shrink-0" aria-hidden="true"></Headphones>
        {line.status}
      </span>
      {line.duration && (
        <span className="flex items-center gap-1">
          <span aria-hidden="true">·</span>
          <span className="font-num">{line.duration}</span>
        </span>
      )}
    </p>
  )
}

export default ListenedLine
