import { MAX_CONTEXT_LINES } from "./sentence-analysis"

export type LineContext = { before: string[]; after: string[] }

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, index) => line === b[index])

const around = (lines: readonly string[], index: number): LineContext => ({
  before: lines.slice(Math.max(0, index - MAX_CONTEXT_LINES), index),
  after: lines.slice(index + 1, index + 1 + MAX_CONTEXT_LINES),
})

export const explainContext = (
  lines: readonly string[] | null,
  sentence: string,
  claimed: LineContext,
): LineContext | null => {
  if (!lines) return null
  const hits = lines.flatMap((line, index) => (line === sentence ? [index] : []))
  if (hits.length === 0) return null
  const contexts = hits.map(index => around(lines, index))
  return (
    contexts.find(context => same(context.before, claimed.before) && same(context.after, claimed.after)) ?? contexts[0]
  )
}
