import { alignWords } from "./align-words.ts"
import { DEFAULTS as RETIME, retimeCaptions } from "./retime-captions.ts"
import { timestampToSeconds } from "./vtt-to-sentences.ts"
import { appleByRow, offsetsByRow } from "./word-times.ts"

export const REOPEN_LEAD_MS = 200
const SQUASHED_MS_PER_WORD = 80

const squashed = closing => {
  const heard = closing?.heard.filter(Boolean)
  if (!heard?.length) return false
  const end = closing.next ?? heard.at(-1).end
  return ((end - heard[0].start) * 1000) / closing.heard.length < SQUASHED_MS_PER_WORD
}

const collapsed = offsets => offsets?.length > 1 && offsets[0] === offsets[1]
const ties = offsets => offsets.filter((ms, k) => k > 0 && ms === offsets[k - 1]).length
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
const ms = timestamp => Math.round(timestampToSeconds(timestamp) * 1000)

export const writesAnything = counts => Boolean(counts.added || counts.reopened || counts.closed || counts.split)

function appleTimes(closing, start, from, to) {
  if (!closing.heard[from - 1]) return null
  const rel = seconds => Math.round((seconds - start) * 1000)
  const times = closing.heard.map(h => (h ? rel(h.start) : null))
  for (const gap of closing.gaps.filter(g => g.to >= from && g.from <= to)) {
    const count = gap.to - gap.from + 1
    if (!gap.heard?.length || (count > 1 && gap.heard.length > count + 1)) return null
    const first = gap.heard[0].start
    const span = gap.heard.at(-1).end - first
    for (let m = 0; m < count; m++) times[gap.from + m] = rel(first + (span * m) / count)
  }
  const heard = times.slice(from, to + 1).filter(t => t !== null)
  if (heard.some((t, k) => k > 0 && t === heard[k - 1])) return null
  return { times, rel }
}

const between = (times, low, high) => {
  let running = low
  return times.map(t => (running = Math.max(running, Math.min(t ?? running, high))))
}

function closeTail(whisper, closing, start, capSeconds) {
  const n = whisper.length
  let from = n - 1
  while (from > 0 && whisper[from - 1] === whisper[n - 1]) from--
  const apple = appleTimes(closing, start, from, n - 1)
  if (!apple) return null

  const cap = capSeconds === null ? Infinity : apple.rel(capSeconds)
  const tail = between(apple.times.slice(from), whisper[from - 1], cap)
  const offsets = [...whisper.slice(0, from), ...tail]
  const lastShiftMs = tail.at(-1) - whisper.at(-1)
  if (new Set(tail).size < 2 || lastShiftMs < REOPEN_LEAD_MS) return null
  return { offsets, words: n - from, lastShiftMs }
}

const middleRuns = offsets => {
  const runs: { from: number; to: number }[] = []
  for (let from = 1; from < offsets.length - 1; from++) {
    let to = from
    while (to + 1 < offsets.length && offsets[to + 1] === offsets[from]) to++
    if (to > from && offsets[from - 1] !== offsets[from] && to < offsets.length - 1) runs.push({ from, to })
    from = to
  }
  return runs
}

function closeMiddle(whisper, current, closing, start) {
  let offsets = current
  const done: { words: number; spreadMs: number }[] = []
  for (const { from, to } of middleRuns(whisper)) {
    const apple = appleTimes(closing, start, from, to)
    if (!apple) continue
    const middle = between(apple.times.slice(from, to + 1), offsets[from - 1], offsets[to + 1])
    const spreadMs = middle.at(-1) - middle[0]
    const span = [offsets[from - 1], ...middle, offsets[to + 1]]
    if (spreadMs < REOPEN_LEAD_MS || span.some((t, k) => k > 0 && t === span[k - 1])) continue
    offsets = [...offsets.slice(0, from), ...middle, ...offsets.slice(to + 1)]
    done.push({ words: to - from + 1, spreadMs })
  }
  if (!done.length) return null
  return {
    offsets,
    runs: done.length,
    words: done.reduce((sum, d) => sum + d.words, 0),
    spreadMs: Math.max(...done.map(d => d.spreadMs)),
  }
}

export function appleFill({ rows, file, served }) {
  const current = offsetsByRow(rows, file)
  const marked = appleByRow(rows, file)
  const aligned = alignWords(rows, served)
  if (!aligned.ok)
    return {
      ok: false,
      warnings: aligned.warnings,
      filled: [],
      reopened: [],
      closed: [],
      split: [],
      perRow: current,
      fromApple: marked,
    }

  const unreliable = rows.map((_, i) => squashed(aligned.closings[i]))
  const filled = rows.map((_, i) => i).filter(i => !current[i] && aligned.offsets[i] && !unreliable[i])

  const opened = alignWords(rows, served, { headMin: 0 })
  const reopen = rows
    .map((_, i) => i)
    .filter(i => {
      const whisper = current[i]
      const apple = opened.offsets[i]
      const line = opened.lines[i]
      return (
        collapsed(whisper) &&
        !marked[i] &&
        !unreliable[i] &&
        apple &&
        line!.firstMatched &&
        line!.prevMatched &&
        whisper[0] - line!.rawMs >= REOPEN_LEAD_MS &&
        apple[0] !== apple[1] &&
        ties(apple) <= ties(whisper)
      )
    })

  const opening = current.map((offsets, i) =>
    reopen.includes(i) ? opened.offsets[i] : (offsets ?? (filled.includes(i) ? aligned.offsets[i] : null)),
  )

  const nextStart = i => {
    const next = rows[i + 1]
    if (!next) return null
    return opened.closings[i]!.next ?? timestampToSeconds(next.startTime) + (opening[i + 1]?.[0] ?? 0) / 1000
  }
  const tiesNextOpening = (i, lastMs) => {
    const following = opening[i + 1]
    if (!(following?.length > 1) || collapsed(following)) return false
    const floor = ms(rows[i].startTime) + lastMs + RETIME.minLineSeconds * 1000
    return ms(rows[i + 1].startTime) + following[1] <= floor
  }
  const closed: { index: number; offsets: number[]; words: number; lastShiftMs: number }[] = []
  for (const [i, whisper] of current.entries()) {
    if (!whisper || whisper.length < 2 || marked[i] || unreliable[i] || reopen.includes(i) || !opened.closings[i])
      continue
    const next = nextStart(i)
    const tail = closeTail(
      whisper,
      opened.closings[i],
      timestampToSeconds(rows[i].startTime),
      next === null ? null : next - RETIME.minLineSeconds,
    )
    if (tail && !tiesNextOpening(i, tail.offsets.at(-1))) closed.push({ index: i, ...tail })
  }

  const perRow = opening.map((offsets, i) => closed.find(c => c.index === i)?.offsets ?? offsets)
  const split: { index: number; runs: number; words: number; spreadMs: number }[] = []
  for (const [i, whisper] of current.entries()) {
    if (!whisper || marked[i] || unreliable[i] || reopen.includes(i) || !opened.closings[i]) continue
    const middle = closeMiddle(whisper, perRow[i], opened.closings[i], timestampToSeconds(rows[i].startTime))
    if (!middle) continue
    perRow[i] = middle.offsets
    split.push({ index: i, runs: middle.runs, words: middle.words, spreadMs: middle.spreadMs })
  }
  const fromApple = marked.map(
    (mark, i) => mark || filled.includes(i) || reopen.includes(i) || closed.some(c => c.index === i),
  )

  const retimed = retimeCaptions(rows, perRow)
  const reopened = reopen.map(i => ({
    index: i,
    leadMs: current[i][0] - opened.lines[i]!.rawMs,
    partial: ms(retimed.sentences[i].startTime) > ms(rows[i].startTime) + opened.lines[i]!.rawMs,
    stillTogether: collapsed(retimed.offsets[i]),
    laterShiftMs: median(perRow[i].slice(1).map((apple, k) => Math.abs(apple - current[i][k + 1]))),
  }))

  return {
    ok: true,
    warnings: [],
    filled,
    reopened,
    closed: closed.map(({ index, words, lastShiftMs }) => ({ index, words, lastShiftMs })),
    split,
    perRow,
    fromApple,
  }
}
