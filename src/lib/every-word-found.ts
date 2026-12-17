import { type CaptionData, exactQuery, isQuotedQuery, queryWords, startsWithWord } from "./caption-search"

export type WordSearch = (query: string) => Promise<{ results: readonly { data: () => Promise<CaptionData> }[] }>

export const abortable = (signal: AbortSignal) => {
  if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError")
}

const wordFound = async (word: string, signal: AbortSignal, search: WordSearch) => {
  if ((await search(exactQuery(word))).results.length) return true
  const bare = word.replaceAll('"', "")
  abortable(signal)
  const [first] = (await search(bare)).results
  return first ? startsWithWord(await first.data(), bare) : false
}

export const everyWordFound = async (term: string, signal: AbortSignal, search: WordSearch) => {
  if (isQuotedQuery(term)) return true
  for (const word of queryWords(term)) {
    abortable(signal)
    if (!(await wordFound(word, signal, search))) return false
  }
  return true
}
