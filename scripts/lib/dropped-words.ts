import { type Span, silentSeconds } from "./silence.ts"
import {
  type CaptionToken,
  type SourceToken,
  alignTokens,
  captionTokens,
  sourceTokens,
  withoutStyle,
} from "./transcript-diff.ts"
import { type Sentence, timestampToSeconds } from "./vtt-to-sentences.ts"
import type { TimedWord } from "./whisper-words.ts"

interface DroppedWord {
  lineIndex: number
  wordIndex: number
  anchor: string | null
  following: string | null
  heard: string
  from: number
  to: number
  spare: number
  voiced: number
}

interface WordInsert {
  wordIndex: number
  anchor: string | null
  heard: string
  following?: string | null
}

interface CaptionWord {
  line: number
  k: number
  text: string
  start: number
  end: number
}

export const DEFAULTS = { minSpare: 0.5, coverShare: 0.7, minVoiced: 0.5, baseSeconds: 0.12, perChar: 0.065, lead: 0.3 }

const SPOKEN_SYMBOL: Record<string, string> = {
  dollar: "$",
  dollars: "$",
  percent: "%",
  cents: "¢",
  euro: "€",
  euros: "€",
  pound: "£",
  pounds: "£",
}
const TRAILING = /[^\p{L}\p{N}']+$/u
const CLOSING = /[.?!…]["”’)]*$/
const wordIndexAt = (text: string, offset: number) => text.slice(0, offset).split(/\s+/).filter(Boolean).length

function editDistance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

function misheardOpenerRun(
  hunk: { at: number; ours: CaptionToken[]; theirs: SourceToken[] },
  ours: readonly CaptionToken[],
) {
  if (hunk.ours.length !== 1 || hunk.theirs.length < 2) return null
  const mine = hunk.ours[0]
  const prev = ours[hunk.at - 1]
  const heard = hunk.theirs.at(-1)!
  const run = hunk.theirs.slice(0, -1)
  if (!prev || mine.line !== prev.line + 1) return null
  if (mine.norm.length < 3 || heard.norm.length < 3 || mine.norm[0] !== heard.norm[0]) return null
  if (editDistance(mine.norm, heard.norm) > 1) return null
  const joined = run.map(t => t.norm).join("") + heard.norm
  if (editDistance(joined, mine.norm) <= Math.max(2, Math.floor(mine.norm.length / 3))) return null
  return run
}

function timedWords(rows: readonly Sentence[], timed: readonly (readonly number[] | null)[]) {
  const words: CaptionWord[] = []
  rows.forEach((row, line) => {
    const offsets = timed[line]
    const texts = row.text.split(/\s+/).filter(Boolean)
    if (!offsets || offsets.length !== texts.length) return
    const start = timestampToSeconds(row.startTime)
    const end = timestampToSeconds(row.endTime)
    texts.forEach((text, k) =>
      words.push({
        line,
        k,
        text,
        start: start + offsets[k] / 1000,
        end: k + 1 < offsets.length ? start + offsets[k + 1] / 1000 : end,
      }),
    )
  })
  return words
}

export function findDroppedWords(
  {
    rows,
    timed,
    served,
    silence,
  }: {
    rows: readonly Sentence[]
    timed: readonly (readonly number[] | null)[]
    served: readonly TimedWord[]
    silence: readonly Span[]
  },
  options: Partial<typeof DEFAULTS> = {},
): DroppedWord[] {
  const o = { ...DEFAULTS, ...options }
  const lines = rows.map(r => r.text)
  const words = timedWords(rows, timed)
  const ours = captionTokens(lines)
  const theirs = sourceTokens(served.map(w => ({ start: w.start, text: w.text })))
  const endOf = new Map(served.map(w => [w.start, w.end]))
  const needs = (w: CaptionWord) => o.baseSeconds + o.perChar * w.text.length

  const found: DroppedWord[] = []
  for (const hunk of alignTokens(ours, theirs).hunks) {
    const run = hunk.ours.length ? misheardOpenerRun(hunk, ours) : hunk.theirs
    if (!run || !withoutStyle(run.map(t => t.norm)).length) continue
    const prev = ours[hunk.at - 1]
    if (!prev) continue
    if (run.every(t => SPOKEN_SYMBOL[t.norm] && lines[prev.line].includes(SPOKEN_SYMBOL[t.norm]))) continue
    const wordIndex = wordIndexAt(lines[prev.line], prev.start)
    const host = words.find(w => w.line === prev.line && w.k === wordIndex)
    if (!host) continue
    const next = ours[hunk.at]
    const nextIndex = next ? wordIndexAt(lines[next.line], next.start) : null
    const lastIndex = lines[prev.line].split(/\s+/).filter(Boolean).length - 1
    const adjacent =
      !next ||
      (next.line === prev.line
        ? nextIndex === wordIndex + 1
        : next.line === prev.line + 1 && nextIndex === 0 && wordIndex === lastIndex)
    if (!adjacent) continue
    const after = next && words.find(w => w.line === next.line && w.k === nextIndex)
    const from = run[0].time
    const to = endOf.get(run.at(-1)!.time) ?? from
    if (from < host.start - o.lead || to > (after ?? host).end + o.lead) continue
    const spare = words
      .filter(w => w.start < to && from < w.end)
      .reduce((sum, w) => sum + (w.end - w.start) - needs(w), 0)
    const length = to - from
    const voiced = length > 0 ? 1 - silentSeconds(silence, from, to) / length : 0
    if (spare < o.minSpare || spare < length * o.coverShare || voiced < o.minVoiced) continue
    const anchor = theirs[theirs.indexOf(run[0]) - 1]
    const following = theirs[theirs.indexOf(run.at(-1)!) + 1]
    const opensNext = run === hunk.theirs && next && next.line !== prev.line && anchor && CLOSING.test(anchor.raw)
    found.push({
      lineIndex: opensNext ? next.line : prev.line,
      wordIndex: opensNext ? -1 : wordIndex,
      anchor: anchor?.raw ?? null,
      following: following?.raw ?? null,
      heard: run.map(t => t.raw).join(" "),
      from,
      to,
      spare,
      voiced,
    })
  }
  return found
}

export function insertAfterWord(text: string, inserts: readonly WordInsert[]) {
  const parts = text.split(/(\s+)/)
  const lastWord = parts.filter(p => p && !/^\s+$/.test(p)).length - 1
  const at = (k: number) => {
    let seen = -1
    return parts.findIndex(p => p && !/^\s+$/.test(p) && ++seen === k)
  }
  const bare = (w: string) => w.toLowerCase().replace(TRAILING, "")
  const first = parts[at(0)]
  for (const { wordIndex, anchor, heard, following } of [...inserts].sort((a, b) => b.wordIndex - a.wordIndex)) {
    if (wordIndex < 0) {
      const i = at(0)
      const word = parts[i]
      const lower = following && /^\p{Ll}/u.test(following) && bare(following) === bare(first) && !CLOSING.test(heard)
      parts[i] = `${heard} ${lower ? word[0].toLowerCase() + word.slice(1) : word}`
      continue
    }
    const i = at(wordIndex)
    const word = parts[i]
    const own = word.match(TRAILING)?.[0] ?? ""
    const kept = anchor === null ? own : (anchor.match(TRAILING)?.[0] ?? "")
    const closes = wordIndex === lastWord && CLOSING.test(own) && !CLOSING.test(heard)
    const added = closes ? `${heard.replace(TRAILING, "")}${own}` : heard
    parts[i] = `${word.slice(0, word.length - own.length)}${kept} ${added}`
    const n = wordIndex < lastWord && CLOSING.test(added) ? at(wordIndex + 1) : -1
    if (n >= 0 && /^\p{Ll}/u.test(parts[n])) parts[n] = parts[n][0].toUpperCase() + parts[n].slice(1)
  }
  return parts.join("")
}

export function droppedWordsBatch(rows: readonly Sentence[], found: readonly (WordInsert & { lineIndex: number })[]) {
  const byLine = new Map<number, WordInsert[]>()
  for (const f of found) byLine.set(f.lineIndex, [...(byLine.get(f.lineIndex) ?? []), f])
  return [...byLine]
    .sort(([a], [b]) => a - b)
    .map(([lineIndex, inserts]) => ({
      line: lineIndex + 1,
      from: rows[lineIndex].text,
      to: insertAfterWord(rows[lineIndex].text, inserts),
      dropTranslation: true,
    }))
}
