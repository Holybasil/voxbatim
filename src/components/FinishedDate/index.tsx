"use client"

import { completionFor } from "@/lib/episode-completions"
import { useCompletions } from "@/lib/episode-completions-sync"
import { formatListenedDay } from "@/lib/listening"

const FinishedDate = ({ slug }: { slug: string }) => {
  const completion = completionFor(useCompletions().rows, slug)
  if (!completion) return null

  return <p className="text-meta text-fg-muted">Finished {formatListenedDay(new Date(completion.finishedAt))}</p>
}

export default FinishedDate
