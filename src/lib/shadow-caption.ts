import { spokenWordCount } from "./caption-words"

export interface ShadowPart {
  text: string
  word: number | null
  dim: boolean
  picked: boolean
  spoken: boolean | null
}

const isGap = (part: string) => /^\s+$/.test(part)

export const shadowParts = ({
  text,
  lit,
  offsets,
  elapsedMs,
  picked,
}: {
  text: string
  lit: readonly boolean[] | null
  offsets: number[] | null | undefined
  elapsedMs: number | null
  picked: number | null
}): ShadowPart[] => {
  const parts = text.split(/(\s+)/).filter(Boolean)
  const count = parts.filter(part => !isGap(part)).length
  const judged = lit && lit.length === count ? lit : null
  const spoken = offsets && offsets.length === count && elapsedMs !== null ? spokenWordCount(offsets, elapsedMs) : null
  let word = 0
  return parts.map(part => {
    if (isGap(part)) return { text: part, word: null, dim: false, picked: false, spoken: null }
    const at = word++
    return {
      text: part,
      word: at,
      dim: judged ? !judged[at] : false,
      picked: picked === at,
      spoken: spoken === null ? null : at < spoken,
    }
  })
}
