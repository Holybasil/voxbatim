import { type Token, tokenize, tokensOf } from "../../shared/review.ts"

const findNeedle = (tokens: Token[], needle: string[]) => {
  outer: for (let at = 0; at + needle.length <= tokens.length; at++) {
    for (let i = 0; i < needle.length; i++) if (tokens[at + i].word !== needle[i]) continue outer
    return true
  }
  return false
}

export const containsForm = (text: string, forms: readonly string[]) => {
  const tokens = tokenize(text)
  return forms.map(tokensOf).some(needle => needle.length > 0 && findNeedle(tokens, needle))
}
