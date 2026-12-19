import { shiftSeconds } from "./ad-cuts.ts"
import type { Span } from "./silence.ts"
import { type Cue, type Sentence, parseVtt, secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

type RestartStop = "limit" | "at-start" | "not-later"

interface Restart {
  onset: number
  prefix: string
  offset: number
}

export const SPEAKER_PREFIX = /^((?:[A-Z][\w'’.-]*\s){0,2}[A-Z][\w'’.-]*): /
export const SPEAKER_PREFIX_MAX_SHARE = 0.1
export const RESTART_LEAD_SECONDS = 2
export const MIN_ONSET_ADVANCE_SECONDS = 30
export const MAX_RESTARTS = 2
export const SHORT_REDECODE_SECONDS = 30

const TAIL_WORDS = 20
const LEAD_WORDS = 10
const MIN_OVERLAP_WORDS = 2
const MAX_SKIPPED_WORDS = 3

export const rawCues = (vtt: string) => parseVtt(vtt, { keepSpeakers: true })

export const cuesToVtt = (cues: readonly Cue[]) =>
  `WEBVTT\n\n${cues.map(c => `${secondsToTimestamp(c.start)} --> ${secondsToTimestamp(c.end)}\n ${c.text}`).join("\n\n")}\n`

export function runawayOnset(cues: readonly Cue[]) {
  if (!cues.length) return null
  const counts = new Map<string, number>()
  for (const { text } of cues) {
    const prefix = text.match(SPEAKER_PREFIX)?.[0]
    if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
  }
  const [prefix, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0]
  if (count / cues.length <= SPEAKER_PREFIX_MAX_SHARE) return null
  return { onset: cues.find(c => SPEAKER_PREFIX.test(c.text))!.start, prefix, count, total: cues.length }
}

const norm = (word: string) => word.toLowerCase().replace(/[^a-z0-9]/g, "")

export function stitchRedecode(head: readonly Cue[], redecoded: readonly Cue[], onset: number): Cue[] {
  const kept = head.filter(c => c.start < onset)
  const lastEnd = kept.at(-1)?.end ?? 0
  const tail = kept
    .flatMap(c => c.text.split(/\s+/))
    .map(norm)
    .filter(Boolean)
    .slice(-TAIL_WORDS)
  const tokens = redecoded.flatMap((c, cue) => c.text.split(/\s+/).map((raw, at) => ({ cue, at, word: norm(raw) })))
  const lead = tokens.filter(t => t.word).slice(0, LEAD_WORDS)

  let drop = 0
  for (let k = Math.min(tail.length, lead.length); k >= MIN_OVERLAP_WORDS && !drop; k--) {
    const suffix = tail.slice(-k)
    for (let j = 0; j <= MAX_SKIPPED_WORDS && j + k <= lead.length; j++)
      if (suffix.every((w, i) => lead[j + i].word === w)) {
        drop = j + k
        break
      }
  }
  const cut = drop ? lead[drop - 1] : null

  let floor = lastEnd
  const rest: Cue[] = []
  redecoded.forEach((c, cue) => {
    if (cut && cue < cut.cue) return
    const text =
      cut && cue === cut.cue
        ? c.text
            .split(/\s+/)
            .slice(cut.at + 1)
            .join(" ")
        : c.text
    if (!text.split(/\s+/).some(norm)) return
    const start = Math.max(c.start, floor)
    floor = start
    rest.push({ start, end: Math.max(c.end, start), text })
  })
  return [...kept, ...rest]
}

export function nextRestart(
  onset: number,
  previousOnsets: readonly number[],
): { stop: RestartStop } | { stop?: undefined; offset: number } {
  if (previousOnsets.length >= MAX_RESTARTS) return { stop: "limit" }
  const offset = Number((onset - RESTART_LEAD_SECONDS).toFixed(3))
  if (offset <= 0) return { stop: "at-start" }
  const last = previousOnsets.at(-1)
  if (last != null && onset < last + MIN_ONSET_ADVANCE_SECONDS) return { stop: "not-later" }
  return { offset }
}

export function rescueDecode({ vtt, decode }: { vtt: string; decode: (offset: number) => string }) {
  let current = vtt
  const restarts: Restart[] = []
  for (;;) {
    const cues = rawCues(current)
    const runaway = runawayOnset(cues)
    if (!runaway) return { vtt: current, restarts, runaway: null }
    const next = nextRestart(
      runaway.onset,
      restarts.map(r => r.onset),
    )
    if (next.stop)
      return { vtt: current, restarts, runaway: { onset: runaway.onset, prefix: runaway.prefix, reason: next.stop } }
    const stitched = stitchRedecode(cues, rawCues(decode(next.offset)), runaway.onset)
    const reached = stitched.at(-1)?.end ?? 0
    if (reached < (cues.at(-1)?.end ?? 0) - SHORT_REDECODE_SECONDS)
      return {
        vtt: current,
        restarts,
        runaway: { onset: runaway.onset, prefix: runaway.prefix, reason: "short", reached },
      }
    current = cuesToVtt(stitched)
    restarts.push({ onset: runaway.onset, prefix: runaway.prefix, offset: next.offset })
  }
}

export function appPosition(
  seconds: number,
  cuts: readonly Span[],
  rows: readonly Pick<Sentence, "startTime" | "text">[],
) {
  const cut = cuts.find(([s, e]) => seconds > s && seconds < e)
  const at = shiftSeconds(cut ? cut[1] : seconds, cuts)!
  const starts = rows.map(r => timestampToSeconds(r.startTime))
  const index = cut
    ? starts.findIndex(s => s >= at - 0.001)
    : Math.max(
        0,
        starts.findLastIndex(s => s <= at + 0.001),
      )
  const inCut = cut ? (cut[0] <= 0.001 ? "head" : "ad") : null
  if (index === -1) return { inCut, line: null }
  return { inCut, line: index + 1, startTime: rows[index].startTime, text: rows[index].text }
}

const SENTENCE_BUCKET_SECONDS = 600

export function sentenceLengthPer10Min(rows: readonly Pick<Sentence, "startTime" | "text">[]) {
  const buckets: { words: number; sentences: number }[] = []
  for (const { startTime, text } of rows) {
    const k = Math.floor(timestampToSeconds(startTime) / SENTENCE_BUCKET_SECONDS)
    buckets[k] ??= { words: 0, sentences: 0 }
    buckets[k].words += text.split(/\s+/).filter(Boolean).length
    buckets[k].sentences += 1
  }
  return Array.from(buckets, b => (b ? Math.round(b.words / b.sentences) : null))
}
