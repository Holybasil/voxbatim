import { collapseSeconds } from "./ad-cuts.ts"
import { normalize, spokenWords } from "./retime-captions.ts"
import type { Span } from "./silence.ts"
import { type Sentence, timestampToSeconds } from "./vtt-to-sentences.ts"

interface HeardWord {
  start: number
  end: number
  text: string
}

interface Anchor {
  line: number
  word: number
  offset: number
}

interface Stretch {
  first: Anchor
  last: Anchor
  offset: number
  offAt: number | null
}

const STRETCHES = {
  headWords: 5,
  maxError: 1,
  newStretch: 3,
  seamSeconds: 2,
  minExtraWords: 3,
  placeSeconds: 2,
  offRun: 5,
  offSeconds: 0.5,
}

const median = (sorted: readonly number[]) => sorted[Math.floor(sorted.length / 2)]

function anchorsOf(
  heads: (string | null)[],
  timesOf: (line: number) => readonly number[],
  words: readonly HeardWord[],
): Anchor[] {
  const spoken = words.map((w, word) => ({ word, text: normalize(w.text) })).filter(w => w.text)
  const heard = new Map<string, number | null>()
  for (let i = 0; i + STRETCHES.headWords <= spoken.length; i++) {
    const head = spoken
      .slice(i, i + STRETCHES.headWords)
      .map(w => w.text)
      .join(" ")
    heard.set(head, heard.has(head) ? null : spoken[i].word)
  }
  return heads.flatMap((head, line) => {
    const word = head === null ? null : heard.get(head)
    if (word == null) return []
    const gaps = timesOf(line).map((at, k) => words[word + k].start - at)
    return [{ line, word, offset: median(gaps.sort((a, b) => a - b)) }]
  })
}

function firstOffRun(anchors: readonly Anchor[], offset: number) {
  const { offRun, offSeconds } = STRETCHES
  for (let k = 0; k + offRun <= anchors.length; k++) {
    const gaps = anchors.slice(k, k + offRun).map(a => Math.abs(a.offset - offset))
    if (median(gaps.sort((a, b) => a - b)) > offSeconds) return anchors[k].line
  }
  return null
}

export function stretchesOf(
  anchors: readonly Anchor[],
  canJump: (before: Anchor, after: Anchor) => boolean,
): Stretch[] {
  const { maxError, newStretch } = STRETCHES
  const best = [0]
  const from = [0]
  const offsets = [0]
  for (let end = 1; end <= anchors.length; end++) {
    best[end] = Infinity
    const sorted: number[] = []
    for (let start = end - 1; start >= 0; start--) {
      const { offset } = anchors[start]
      const at = sorted.findIndex(o => o > offset)
      sorted.splice(at === -1 ? sorted.length : at, 0, offset)
      if (start > 0 && !canJump(anchors[start - 1], anchors[start])) continue
      const middle = median(sorted)
      const cost =
        best[start] + newStretch + sorted.reduce((sum, o) => sum + Math.min(maxError, Math.abs(o - middle)), 0)
      if (cost < best[end]) {
        best[end] = cost
        from[end] = start
        offsets[end] = middle
      }
    }
  }
  const stretches: Stretch[] = []
  for (let end = anchors.length; end > 0; end = from[end]) {
    const offset = offsets[end]
    const all = anchors.slice(from[end], end)
    const own = all.filter(a => Math.abs(a.offset - offset) < maxError)
    stretches.unshift({ first: own[0], last: own.at(-1)!, offset, offAt: firstOffRun(all, offset) })
  }
  return stretches
}

export function wordsByStretch(
  rows: readonly Sentence[],
  perRow: readonly (readonly number[] | null)[],
  words: readonly HeardWord[],
  { duration, adCuts = [] }: { duration: number; adCuts?: readonly Span[] },
): { words: HeardWord[]; offAt: number | null } {
  const opensAt = rows.map((r, i) => timestampToSeconds(r.startTime) + (perRow[i]?.[0] ?? 0) / 1000)
  const spoken = rows.map(r => spokenWords(r.text))
  const heads = spoken.map(own =>
    own.length < STRETCHES.headWords ? null : own.slice(0, STRETCHES.headWords).join(" "),
  )
  const timesOf = (line: number) => {
    const offsets = perRow[line]
    if (!offsets) return [opensAt[line]]
    const start = timestampToSeconds(rows[line].startTime)
    return offsets.slice(0, STRETCHES.headWords).map(ms => start + ms / 1000)
  }
  const seams = adCuts.map(([start]) => collapseSeconds(start, adCuts))
  const captionWords = spoken.map(own => own.length)
  const canJump = (before: Anchor, after: Anchor) => {
    const { seamSeconds, minExtraWords } = STRETCHES
    if (seams.some(at => at >= opensAt[before.line] - seamSeconds && at <= opensAt[after.line] + seamSeconds))
      return true
    const jump = after.offset - before.offset
    const ours = captionWords.slice(before.line, after.line).reduce((sum, n) => sum + n, 0)
    const extra = (after.word - before.word - ours) * Math.sign(jump)
    return extra >= Math.max(minExtraWords, Math.abs(jump))
  }
  const stretches = stretchesOf(anchorsOf(heads, timesOf, words), canJump)

  const between = (s: Stretch, next: Stretch, from: number) => {
    const kept: HeardWord[] = []
    let word = from
    for (let line = s.last.line + 1; line < next.first.line; line++) {
      const own = spoken[line]
      const places = words.slice(word, next.first.word - own.length + 1).flatMap((w, k) =>
        own.length && own.every((text, n) => normalize(words[word + k + n].text) === text)
          ? [s.offset, next.offset].map(offset => ({
              at: word + k,
              offset,
              gap: Math.abs(w.start - offset - opensAt[line]),
            }))
          : [],
      )
      const place = places.sort((a, b) => a.gap - b.gap)[0]
      if (!place || place.gap > STRETCHES.placeSeconds) continue
      word = place.at + own.length
      for (const w of words.slice(place.at, word))
        kept.push({ ...w, start: w.start - place.offset, end: w.end - place.offset })
    }
    return kept
  }

  const placed = stretches.flatMap((s, i) => {
    const next = stretches[i + 1]
    const lastRow = next ? rows[s.last.line] : rows.at(-1)!
    const closes = next
      ? Math.min(timestampToSeconds(lastRow.endTime), opensAt[next.first.line])
      : Math.min(duration, timestampToSeconds(lastRow.endTime))
    const own = words
      .slice(0, next?.first.word)
      .map((w, word) => ({ ...w, word, start: w.start - s.offset, end: w.end - s.offset }))
      .filter(w => w.word >= (i === 0 ? 0 : s.first.word) && w.start >= 0 && w.start < closes)
    if (!next) return own.map(({ start, end, text }) => ({ start, end, text }))
    const line = spoken[s.last.line]
    const expected = s.last.word + line.length - 1
    const closing = own
      .filter(w => w.word >= s.last.word && normalize(w.text) === line.at(-1))
      .sort((a, b) => Math.abs(a.word - expected) - Math.abs(b.word - expected))[0]
    const heardUntil = Math.max(s.last.word + STRETCHES.headWords - 1, closing?.word ?? 0)
    return [
      ...own.filter(w => w.word <= heardUntil).map(({ start, end, text }) => ({ start, end, text })),
      ...between(s, next, heardUntil + 1),
    ]
  })
  return { words: placed, offAt: stretches.find(s => s.offAt !== null)?.offAt ?? null }
}
