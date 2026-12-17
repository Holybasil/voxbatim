/**
 * Two partitions of the same sentence, reconciled into one that the DOM can hold.
 *
 * A collection card draws two things over the same glyphs: the yellow underline marking the phrase
 * that was saved, and — while that sentence is playing — the word-by-word sweep. They are split at
 * different places (a phrase boundary is not a word boundary) and the DOM is a tree, so they cannot
 * both be a flat list of spans.
 *
 * The fix is to cut the word parts at the phrase's edges as well, then hand back at most three runs:
 * before the mark, the mark, after it. The mark is one contiguous run on purpose — adjacent `<mark>`
 * elements would break the underline into segments with gaps between them.
 */
import { isWordChar } from "../../shared/sentence-analysis.ts"
import type { CaptionPart } from "./caption-words"

export interface MarkedRun {
  marked: boolean
  parts: CaptionPart[]
}

const spanAt = (sentence: string, span: string) => {
  for (let at = sentence.indexOf(span); at !== -1; at = sentence.indexOf(span, at + 1)) {
    if (!isWordChar(sentence[at - 1]) && !isWordChar(sentence[at + span.length])) return at
  }
  return sentence.indexOf(span)
}

export function markParts(parts: CaptionPart[], selectedText: string | null): MarkedRun[] {
  const sentence = parts.map(part => part.text).join("")

  if (!selectedText) return [{ marked: false, parts }]
  const at = spanAt(sentence, selectedText)
  if (at === -1) return [{ marked: false, parts }]

  const markStart = at
  const markEnd = at + selectedText.length

  const before: CaptionPart[] = []
  const marked: CaptionPart[] = []
  const after: CaptionPart[] = []

  let offset = 0
  for (const part of parts) {
    const start = offset
    const end = offset + part.text.length
    offset = end

    // Whole part on one side of the phrase — the common case, no cutting needed.
    if (end <= markStart) {
      before.push(part)
      continue
    }
    if (start >= markEnd) {
      after.push(part)
      continue
    }

    // Straddles an edge. Each piece inherits the part's own spoken state: cutting is about where the
    // underline stops, and says nothing about whether the word has been said.
    const head = part.text.slice(0, Math.max(0, markStart - start))
    const middle = part.text.slice(Math.max(0, markStart - start), Math.min(part.text.length, markEnd - start))
    const tail = part.text.slice(Math.min(part.text.length, markEnd - start))

    if (head) before.push({ text: head, spoken: part.spoken })
    if (middle) marked.push({ text: middle, spoken: part.spoken })
    if (tail) after.push({ text: tail, spoken: part.spoken })
  }

  const runs: MarkedRun[] = []
  if (before.length) runs.push({ marked: false, parts: before })
  if (marked.length) runs.push({ marked: true, parts: marked })
  if (after.length) runs.push({ marked: false, parts: after })
  return runs
}

export function markSpans(parts: CaptionPart[], spans: readonly string[]): MarkedRun[] {
  const sentence = parts.map(part => part.text).join("")
  const ranges = spans
    .flatMap(span => {
      const at = span === "" ? -1 : spanAt(sentence, span)
      return at === -1 ? [] : [[at, at + span.length] as const]
    })
    .sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [start, end] of ranges) {
    const last = merged.at(-1)
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  if (merged.length === 0) return [{ marked: false, parts }]

  const inside = (at: number) => merged.some(([start, end]) => at >= start && at < end)
  const cuts = merged.flat()
  const runs: MarkedRun[] = []
  const push = (piece: CaptionPart, marked: boolean) => {
    const last = runs.at(-1)
    if (last && last.marked === marked) last.parts.push(piece)
    else runs.push({ marked, parts: [piece] })
  }

  let offset = 0
  for (const part of parts) {
    const start = offset
    const end = offset + part.text.length
    offset = end
    const edges = [start, ...cuts.filter(cut => cut > start && cut < end), end]
    for (let index = 0; index < edges.length - 1; index++) {
      const text = part.text.slice(edges[index] - start, edges[index + 1] - start)
      if (text) push({ text, spoken: part.spoken }, inside(edges[index]))
    }
  }
  return runs
}
