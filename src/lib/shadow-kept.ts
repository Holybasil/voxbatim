import type { ShadowHint } from "./shadow-hint"
import type { WordScored } from "./shadow-payload"

export interface WordTake {
  verdict: Exclude<WordScored, { verdict: "unheard" }>
  url: string
}

export interface KeptTake {
  id: string
  url: string
  lit: boolean[]
  hints: (ShadowHint | null)[]
  words: Readonly<Record<number, WordTake>>
}

export interface ShadowKept {
  get: (slug: string, sentence: string) => KeptTake | null
  keep: (slug: string, sentence: string, take: KeptTake) => string[]
  keepWord: (slug: string, sentence: string, id: string, word: number, take: WordTake) => string[]
  holdsFailed: (slug: string, sentence: string) => boolean
  clear: () => string[]
  subscribe: (listener: () => void) => () => void
}

const keyOf = (slug: string, sentence: string) => `${slug}\u0000${sentence}`

const wordUrls = (take: KeptTake) => Object.values(take.words).map(word => word.url)

export const createShadowKept = (): ShadowKept => {
  const takes = new Map<string, KeptTake>()
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach(listener => listener())
  return {
    get: (slug, sentence) => takes.get(keyOf(slug, sentence)) ?? null,
    keep: (slug, sentence, take) => {
      const key = keyOf(slug, sentence)
      const old = takes.get(key)
      takes.set(key, take)
      changed()
      if (!old) return []
      return [...(old.url !== take.url ? [old.url] : []), ...wordUrls(old)]
    },
    keepWord: (slug, sentence, id, word, take) => {
      const key = keyOf(slug, sentence)
      const line = takes.get(key)
      if (!line || line.id !== id) return [take.url]
      const old = line.words[word]
      takes.set(key, { ...line, words: { ...line.words, [word]: take } })
      changed()
      return old && old.url !== take.url ? [old.url] : []
    },
    holdsFailed: (slug, sentence) => !takes.has(keyOf(slug, sentence)),
    clear: () => {
      const urls = [...takes.values()].flatMap(take => [take.url, ...wordUrls(take)])
      takes.clear()
      changed()
      return urls
    },
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const litShown = (
  lit: readonly boolean[] | null,
  words: KeptTake["words"],
  picked: number | null,
): boolean[] | null => lit && lit.map((on, i) => on || (i !== picked && words[i]?.verdict.verdict === "right"))
