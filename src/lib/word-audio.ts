import type { ShadowHint } from "./shadow-hint"

export const PREFETCH_WORDS = 8

export const wordsToFetch = (hints: readonly (ShadowHint | null)[], known: ReadonlySet<string>) => {
  const words: string[] = []
  for (const hint of hints) {
    if (words.length >= PREFETCH_WORDS) break
    if (hint?.say && !known.has(hint.say) && !words.includes(hint.say)) words.push(hint.say)
  }
  return words
}

export const wordAudioUrl = (word: string) => `/api/shadow/word?${new URLSearchParams({ text: word })}`
