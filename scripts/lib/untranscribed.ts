import { clampToCuts, shiftSeconds } from "./ad-cuts.ts"
import { silentSeconds } from "./silence.ts"
import type { Span } from "./silence.ts"
import { parseVtt } from "./vtt-to-sentences.ts"

export const DEFAULTS = { minGap: 2, minVoiced: 1 }
export const JUDGE_DEFAULTS = { edge: 0.25 }

export const servedCues = (vtt, adCuts: Span[] = []) =>
  parseVtt(vtt).flatMap(cue => {
    const kept = clampToCuts(cue.start, cue.end, adCuts)
    return kept ? [{ start: shiftSeconds(kept[0], adCuts), end: shiftSeconds(kept[1], adCuts) }] : []
  })

export function untranscribedStretches(cues, silence, options = {}) {
  const { minGap, minVoiced } = { ...DEFAULTS, ...options }
  const stretches: { start: number; end: number; voiced: number }[] = []
  for (let i = 1; i < cues.length; i++) {
    const start = cues[i - 1].end
    const end = cues[i].start
    if (end - start < minGap) continue
    const silent = silentSeconds(silence, start, end)
    const voiced = end - start - silent
    if (voiced > minVoiced) stretches.push({ start, end, voiced })
  }
  return stretches
}

function wordsAround(stretch, words, adCuts, edge) {
  const served = words
    .map(w => ({ text: w.text, start: shiftSeconds(w.start, adCuts), end: shiftSeconds(w.end, adCuts) }))
    .filter(w => w.start != null && w.end != null)
  const middle = w => (w.start + w.end) / 2
  return {
    inside: served.filter(w => middle(w) > stretch.start + edge && middle(w) < stretch.end - edge),
    before: served.findLast(w => middle(w) <= stretch.start + edge)?.end ?? null,
    after: served.find(w => middle(w) >= stretch.end - edge)?.start ?? null,
  }
}

function judgeOne(stretch, after, apple, adCuts, edge) {
  const between = after >= 0 && after + 1 < apple.covered.length
  const inserted = between ? apple.insertions.filter(i => i.after === after && i.before === after + 1) : []
  const timed = apple.timelineMatches ? wordsAround(stretch, apple.words, adCuts, edge) : null
  const times = { appleBefore: timed?.before ?? null, appleAfter: timed?.after ?? null }

  if (inserted.length)
    return {
      verdict: "missing",
      by: "text",
      heard: inserted.map(i => i.heard).join(" … "),
      ...times,
      reason: timed ? null : "Apple's audio is a different delivery, so these words may be an ad only its copy carries",
    }
  if (timed)
    return timed.inside.length
      ? { verdict: "mistimed", by: "time", heard: timed.inside.map(w => w.text).join(" "), ...times, reason: null }
      : { verdict: "no-speech", by: "time", heard: null, ...times, reason: null }
  if (between && apple.covered[after] && apple.covered[after + 1])
    return { verdict: "nothing-missing", by: "text", heard: null, ...times, reason: null }
  return {
    verdict: "unknown",
    by: null,
    heard: null,
    ...times,
    reason: "Apple's audio is a different delivery, and its text does not cover the lines either side",
  }
}

const lineBefore = (rowStarts, t) => rowStarts.findLastIndex(start => start <= t)

export function judgeStretches(
  stretches,
  { rowStarts, adCuts = [], apple, problem = null as string | null },
  options = {},
) {
  const { edge } = { ...JUDGE_DEFAULTS, ...options }
  return stretches.map(stretch => {
    const after = lineBefore(rowStarts, stretch.start)
    const judged = apple
      ? judgeOne(stretch, after, apple, adCuts, edge)
      : { verdict: "unknown", by: null, heard: null, appleBefore: null, appleAfter: null, reason: problem }
    return { ...stretch, afterLine: after, ...judged }
  })
}
