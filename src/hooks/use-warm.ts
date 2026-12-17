import { useState } from "react"

import { useMe } from "@/hooks/use-me"
import { utcDay } from "@/lib/model-fuse"
import { type WarmKey, voiceOf, warmLine } from "@/lib/warm-copy"

export const useWarm = () => {
  const voice = voiceOf(useMe())
  const [day] = useState(() => utcDay(Date.now()))
  return { voice, line: (key: WarmKey) => warmLine(key, voice, day) }
}
