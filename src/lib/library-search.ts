import { containsWords, foldWord, tokensOf } from "../../shared/review.ts"

export const containsForm = (text: string, forms: readonly string[]) => {
  const words = tokensOf(text)
  return forms.map(tokensOf).some(needle => needle.length > 0 && containsWords(words, needle))
}

export const foldText = (text: string) => foldWord(text).replace(/\s+/g, " ").trim()

const wholePhrase = (folded: string) =>
  new RegExp(`(?<![a-z0-9]|[a-z0-9]')${folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9]|'[a-z0-9])`)

export const mentionsForm = (text: string, forms: readonly string[]) => {
  const haystack = foldText(text)
  return forms.map(foldText).some(form => form.length > 1 && wholePhrase(form).test(haystack))
}
