import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

import {
  type AlignedSeam,
  type CutJoin,
  DEFAULTS,
  type PlannedSeam,
  type SeamWord,
  type SilenceLevel,
  type WordsFile,
  adFlagsFromCuts,
  alignSeam,
  containment,
  cutSentences,
  cutTrimmed,
  cutsInOrder,
  episodeWords,
  locateInMaster,
  masterIndex,
  normalizeWords,
  planCuts,
  trigramsOf,
} from "./ad-cuts.ts"
import { splitWords } from "./align-words.ts"
import { cuesToVtt } from "./decode-runaway.ts"
import type { Span } from "./silence.ts"
import { ffprobeDuration } from "./trim-audio.ts"
import { type Cue, type Sentence, cuesToSentences, timestampToSeconds } from "./vtt-to-sentences.ts"
import { offsetsByRow } from "./word-times.ts"

export const EDGE_SILENCE_MAX_SECONDS = 30
export const AD_CHECK_FILE = "ad-check.json"
export const AD_PROPOSAL_FILE = "ad-proposal.json"
export const AD_SPONSORS_FILE = "ad-sponsors.json"
const MIXED_MIN_WORDS = 3
const LOCATE_WORDS = 15
const LOCATE_MIN_TRIGRAMS = 4
const SAME_CUT_SECONDS = 0.002

const VERDICTS = ["none", "cut", "left"] as const
type Verdict = (typeof VERDICTS)[number]

export const CAN_CUT = "clears the bar"
export const TWO_CUTS = "two or more cuts"
export const NO_SAFE_CUT = "no safe cut"

export const md5Of = (path: string) => createHash("md5").update(readFileSync(path)).digest("hex")

export const audioFingerprint = (path: string) => ({
  duration: Number(ffprobeDuration(path).toFixed(3)),
  md5: md5Of(path),
})

interface Hit {
  line: number
  start: number
  text: string
  phrases: string[]
  urls: string[]
}

export interface Range {
  first: number
  last: number
  fromWord?: string
}

const AD_PHRASES = [
  /\bbrought to you by\b/gi,
  /\bsponsored by\b/gi,
  /\b(?:word|message)s? from (?:one of )?(?:our|today's|this week's) sponsors?\b/gi,
  /\b(?:today's|this week's|our) sponsor\b/gi,
  /\b(?:presenting|supporting) sponsor\b/gi,
  /\bthanks? (?:again )?to (?:our|today's) sponsors?\b/gi,
  /\bsupport for (?:this|the) (?:show|podcast|episode)\b/gi,
  /\btheir support (?:covers|allows|makes)\b/gi,
  /\bthis (?:episode|show|podcast) is (?:supported|presented) by\b/gi,
  /\bwe'll be right back\b/gi,
  /\b(?:now|and now),? back to (?:the|our) (?:episode|show|conversation|interview)\b/gi,
  /\bback to the episode\b/gi,
  /\b(?:now|and now|so now),? on ?to (?:the|our) (?:episode|show|conversation|interview)\b/gi,
  /\b(?:real )?quick (?:message|word|break)(?: from (?:our|today's|this week's) sponsors?)?,? (?:and|before|then)\b/gi,
  /\bback into (?:it|the (?:episode|show|conversation|interview))\b/gi,
  /\b(?:promo|offer|discount|coupon) code\b/gi,
  /\b(?:[Uu]se|[Ee]nter|[Ww]ith) (?:the )?code [A-Z0-9][A-Za-z0-9]*\b/g,
  /\bterms and conditions apply\b/gi,
  /(?:\d+ ?%|\bpercent) off\b/gi,
]

const URL_PATTERN =
  /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.|\s+dot\s+)(?:com|org|net|io|ai|co|fm|app|tv|club|so|me|dev|xyz|ly|gg|design|studio|link|sh|us|cc)\b(?:\s*(?:\/|\bslash\b)\s*[a-z0-9][a-z0-9-]*)?/gi

const unique = (items: string[]) => [...new Set(items)]

function scanText(raw: string) {
  const text = raw.replace(/[‘’]/g, "'")
  return {
    phrases: unique(AD_PHRASES.flatMap(re => [...text.matchAll(re)].map(m => m[0]))),
    urls: unique([...text.matchAll(URL_PATTERN)].map(m => m[0])),
  }
}

export const scanLines = (lines: readonly Pick<Cue, "start" | "text">[]): Hit[] =>
  lines
    .map((l, i) => ({ line: i + 1, start: l.start, text: l.text, ...scanText(l.text) }))
    .filter(h => h.phrases.length || h.urls.length)

const round2 = (n: number) => Number(n.toFixed(2))

export const edgeGaps = (lines: readonly Cue[], duration: number) => ({
  head: round2(lines[0].start),
  tail: round2(Math.max(0, duration - lines.at(-1)!.end)),
})

interface WordIndex {
  words: string[]
  lineOf: number[]
  positions: Map<string, number[]>
}

function wordIndex(texts: readonly string[]): WordIndex {
  const words: string[] = []
  const lineOf: number[] = []
  texts.forEach((t, i) =>
    normalizeWords(t).forEach(w => {
      words.push(w)
      lineOf.push(i)
    }),
  )
  return { words, lineOf, positions: masterIndex(words).positions }
}

function locate(text: string, index: WordIndex, side: "first" | "last") {
  const all = normalizeWords(text)
  const words = side === "first" ? all.slice(0, LOCATE_WORDS) : all.slice(-LOCATE_WORDS)
  const at = locateInMaster(words, index.positions)
  if (at === null) return null
  const token = Math.min(Math.max(side === "first" ? at : at + words.length - 1, 0), index.words.length - 1)
  return index.lineOf[token]
}

export interface AppleAd {
  start: number
  end: number
  sentences: string[]
  hits: string[]
  inOurs: number | null
  before: { line: number | null; text: string } | null
  after: { line: number | null; text: string } | null
  adjacent: boolean | null
}

export function appleAds(apple: readonly Cue[], lines: readonly Cue[]): AppleAd[] {
  const ours = wordIndex(lines.map(l => l.text))
  const set = new Set(ours.positions.keys())
  const inOurs = apple.map(s => {
    const score = trigramsOf(normalizeWords(s.text)).length < LOCATE_MIN_TRIGRAMS ? null : containment(s.text, set)
    return score !== null && score >= DEFAULTS.exitAdAbove
  })
  const ads: AppleAd[] = []
  let covered = -1
  apple.forEach((s, i) => {
    if (i <= covered) return
    const found = scanText(s.text)
    if (!found.phrases.length && !found.urls.length) return
    if (inOurs[i]) {
      const line = locate(s.text, ours, "first")
      ads.push({
        start: s.start,
        end: s.end,
        sentences: [s.text],
        hits: [...found.phrases, ...found.urls],
        inOurs: line === null ? null : line + 1,
        before: null,
        after: null,
        adjacent: null,
      })
      return
    }
    let first = i
    let last = i
    while (first > 0 && !inOurs[first - 1]) first--
    while (last < apple.length - 1 && !inOurs[last + 1]) last++
    covered = last
    const block = apple.slice(first, last + 1)
    const side = (k: number, at: "first" | "last") => {
      if (k < 0 || k >= apple.length) return null
      const line = locate(apple[k].text, ours, at)
      return { line: line === null ? null : line + 1, text: apple[k].text }
    }
    const before = side(first - 1, "last")
    const after = side(last + 1, "first")
    const blockWords = ` ${block.flatMap(b => normalizeWords(b.text)).join(" ")} `
    const inBlock = (i: number) => {
      const words = normalizeWords(lines[i].text)
      return words.length < MIXED_MIN_WORDS || blockWords.includes(` ${words.join(" ")} `)
    }
    const gapClear = (from: number, to: number) => {
      for (let i = from; i < to; i++) if (!inBlock(i)) return false
      return true
    }
    const adjacent =
      (before && before.line === null) || (after && after.line === null) || (!before && !after)
        ? null
        : before && after && before.line! > after.line!
          ? false
          : gapClear(before ? before.line! : 0, after ? after.line! - 1 : lines.length)
    const hitSentences = block.filter(b => {
      const f = scanText(b.text)
      return f.phrases.length || f.urls.length
    })
    ads.push({
      start: block[0].start,
      end: block.at(-1)!.end,
      sentences: hitSentences.map(b => b.text),
      hits: unique(
        hitSentences.flatMap(b => {
          const f = scanText(b.text)
          return [...f.phrases, ...f.urls]
        }),
      ),
      inOurs: null,
      before,
      after,
      adjacent,
    })
  })
  return ads
}

function anchorAt(anchor: string, apple: WordIndex, side: "after" | "before") {
  const all = normalizeWords(anchor)
  const words = side === "after" ? all.slice(-LOCATE_WORDS) : all.slice(0, LOCATE_WORDS)
  if (words.length < 3) return null
  const at = locateInMaster(words, apple.positions)
  if (at === null) return null
  const k = side === "after" ? words.length - 3 : 0
  const expected = at + k
  const exact = (apple.positions.get(trigramsOf(words.slice(k, k + 3))[0]) ?? []).sort(
    (a, b) => Math.abs(a - expected) - Math.abs(b - expected),
  )[0]
  const start = exact !== undefined && Math.abs(exact - expected) <= 2 ? exact : expected
  return side === "after" ? start + 3 : start
}

function sharedRun(line: readonly string[], apple: readonly string[], from: number, step: 1 | -1) {
  let run = 0
  for (let k = 0; k < line.length; k++) {
    const ours = line[step === 1 ? k : line.length - 1 - k]
    const theirs = apple[step === 1 ? from + k : from - 1 - k]
    if (ours !== theirs) break
    run++
  }
  return run
}

export function mixedByApple(lines: readonly Cue[], ranges: readonly Range[], apple: readonly Cue[]) {
  const index = wordIndex(apple.map(s => s.text))
  const mixed = new Set<number>()
  const isMixed = (k: number, at: number | null, step: 1 | -1) => {
    if (at === null) return false
    const words = normalizeWords(lines[k].text)
    const run = sharedRun(words, index.words, at, step)
    const rest = step === 1 ? words.slice(run) : words.slice(0, words.length - run)
    if (run < MIXED_MIN_WORDS || rest.length < MIXED_MIN_WORDS) return false
    const span = rest.length + LOCATE_WORDS
    const nearby =
      step === 1
        ? index.words.slice(at + run, at + run + span)
        : index.words.slice(Math.max(0, at - run - span), at - run)
    const there = new Set(trigramsOf(nearby))
    const grams = trigramsOf(rest)
    return grams.filter(g => there.has(g)).length / grams.length < DEFAULTS.enterAdBelow
  }
  for (const { first, last } of ranges) {
    if (first > 0 && isMixed(first, anchorAt(lines[first - 1].text, index, "after"), 1)) mixed.add(first)
    if (last < lines.length - 1 && isMixed(last, anchorAt(lines[last + 1].text, index, "before"), -1)) mixed.add(last)
  }
  return [...mixed].sort((a, b) => a - b)
}

export function parseRanges(spec: string, lineCount: number): Range[] {
  const ranges = spec.split(",").map(part => {
    const m = part.trim().match(/^(\d+)(?::([^\s,-]+))?(?:-(\d+))?$/)
    if (!m)
      throw new Error(
        `Invalid range ${JSON.stringify(part)}: use first-last, 1-based line numbers, first:Word to start at a word`,
      )
    const first = Number(m[1])
    const last = Number(m[3] ?? m[1])
    if (first < 1 || last > lineCount) throw new Error(`Range ${part} is outside lines 1–${lineCount}`)
    if (last < first) throw new Error(`Range ${part} runs backwards`)
    return { first: first - 1, last: last - 1, ...(m[2] && { fromWord: m[2] }) }
  })
  ranges.sort((a, b) => a.first - b.first)
  ranges.forEach((r, i) => {
    if (i > 0 && r.first <= ranges[i - 1].last) throw new Error(`Ranges overlap at line ${r.first + 1}`)
  })
  return ranges
}

const inRanges = (ranges: readonly Range[]) => {
  const set = new Set<number>()
  for (const { first, last } of ranges) for (let i = first; i <= last; i++) set.add(i)
  return set
}

export function proposalPlan(lines: readonly Cue[], ranges: readonly Range[], duration: number) {
  const ad = inRanges(ranges)
  const master = cuesToVtt(lines.filter((_, i) => !ad.has(i)))
  return { ...planCuts(lines, ranges, master, duration), master }
}

type Measure = (window: Span) => { words: SeamWord[]; silence: SilenceLevel[] }

type PlacedSeam = PlannedSeam & AlignedSeam

export function placeSeams(plan: ReturnType<typeof proposalPlan>, measure: Measure) {
  const cuts = plan.cuts.map((c): Span => [c[0], c[1]])
  const seams = plan.seams.map((seam): PlacedSeam => {
    let result: AlignedSeam
    try {
      const { words, silence } = measure(seam.window)
      result = alignSeam({ ...seam, words, inEpisode: episodeWords(words, plan.master, seam), silence })
    } catch (e) {
      result = { at: null, reason: `could not measure it: ${(e as Error).message}` }
    }
    if (result.at === null) return { ...seam, ...result }
    const side = seam.edge === "start" ? 0 : 1
    cuts[seam.cut][side] = result.at
    if (cutsInOrder(cuts)) return { ...seam, ...result }
    cuts[seam.cut][side] = seam.boundary
    return { ...seam, at: null, reason: `${result.at.toFixed(2)}s would leave a cut running backwards or into another` }
  })
  return { cuts, seams }
}

export interface Split {
  lines: Cue[]
  ranges: Range[]
  origin: { line: number; part: "whole" | "before" | "after"; full: string }[]
}

export function splitAtWords(lines: readonly Cue[], ranges: readonly Range[], words: WordsFile | null): Split {
  const at = new Map<number, number>()
  const timed: (number[] | null)[] = offsetsByRow(lines, words)
  for (const { first, fromWord } of ranges) {
    if (!fromWord) continue
    const offsets = timed[first]
    if (!offsets) throw new Error(`Line ${first + 1} has no word times to cut from «${fromWord}»`)
    const tokens = splitWords(lines[first].text)
    const w = tokens.findIndex((t, i) => i > 0 && t === fromWord)
    if (w === -1) throw new Error(`Line ${first + 1} has no word «${fromWord}» after its first`)
    if (offsets.length !== tokens.length) throw new Error(`Line ${first + 1}'s word times do not match its words`)
    at.set(first, w)
  }
  const out: Split = { lines: [], ranges: [], origin: [] }
  const index: number[] = []
  lines.forEach((line, i) => {
    index.push(out.lines.length)
    const w = at.get(i)
    if (w === undefined) {
      out.lines.push(line)
      out.origin.push({ line: i, part: "whole", full: line.text })
      return
    }
    const tokens = splitWords(line.text)
    const t = line.start + timed[i]![w] / 1000
    out.lines.push({ ...line, end: t, text: tokens.slice(0, w).join(" ") })
    out.lines.push({ ...line, start: t, text: tokens.slice(w).join(" ") })
    out.origin.push({ line: i, part: "before", full: line.text }, { line: i, part: "after", full: line.text })
  })
  out.ranges = ranges.map(({ first, last }) => ({ first: index[first] + (at.has(first) ? 1 : 0), last: index[last] }))
  return out
}

export function shippedJoins(split: Split, cuts: readonly Span[], keeps: readonly number[]): CutJoin[] {
  const keep = new Set(keeps)
  return split.ranges.map(({ first, last }, k) => {
    const from = keep.has(first) ? first + 1 : first
    const to = keep.has(last) ? last - 1 : last
    const before = split.origin[from - 1]
    const after = split.origin[to + 1]
    return {
      cut: [cuts[k][0], cuts[k][1]],
      before: before && {
        line: before.line,
        text: before.part === "before" ? split.lines[from - 1].text : before.full,
      },
      after: after && { line: after.line, text: after.full },
    }
  })
}

type Simulate = (
  cuts: readonly Span[],
  keeps?: readonly number[],
) => { removed: number[]; added: string[]; warnings: string[] }

export function shippedSimulator(rows: readonly Sentence[], split: Split): Simulate {
  return (cuts, keeps = []) => {
    try {
      const result = cutTrimmed({ sentences: rows, words: null, cuts, joins: shippedJoins(split, cuts, keeps) })
      const indexOf = (line: number, part: Split["origin"][number]["part"]) =>
        split.origin.findIndex(o => o.line === line && o.part === part)
      const removed = result.dropped.map(d => indexOf(d.line, "whole")).filter(j => j !== -1)
      const added: string[] = []
      for (const r of result.retexted) {
        const head = indexOf(r.line, "before")
        if (head !== -1 && r.to === split.lines[head].text) removed.push(head + 1)
        else added.push(r.to)
      }
      for (const d of result.dropped) {
        const head = indexOf(d.line, "before")
        if (head !== -1) removed.push(head, head + 1)
      }
      return { removed: [...new Set(removed)].sort((a, b) => a - b), added, warnings: [] }
    } catch (e) {
      return { removed: [], added: [], warnings: [(e as Error).message] }
    }
  }
}

const DIFF_LOOKAHEAD_LINES = 200

function diffTexts(original: readonly string[], current: readonly string[]) {
  const removed: number[] = []
  const added: string[] = []
  let j = 0
  for (let i = 0; i < original.length;) {
    if (j < current.length && current[j] === original[i]) {
      i++
      j++
    } else if (j < current.length && !original.slice(i, i + DIFF_LOOKAHEAD_LINES).includes(current[j]))
      added.push(current[j++])
    else removed.push(i++)
  }
  added.push(...current.slice(j))
  return { removed, added }
}

const RETRIM_REFUSES = [/still holds what was cut/, /lies wholly inside a cut/]

export function simulateCut(cues: readonly Cue[], lines: readonly Cue[], cuts: readonly Span[]) {
  const sorted = [...cuts].sort((a, b) => a[0] - b[0])
  const uncut = cuesToSentences([...cues]).map(s => ({
    middle: (timestampToSeconds(s.startTime) + timestampToSeconds(s.endTime)) / 2,
    text: s.text,
  }))
  const { kept, warnings } = cutSentences(cues, adFlagsFromCuts(cues, sorted), sorted)
  const { removed, added } = diffTexts(
    uncut.map(u => u.text),
    kept.map(k => k.text),
  )
  const lineAt = (t: number) => {
    let best = 0
    lines.forEach((l, i) => {
      const d = (x: Cue) => (t < x.start ? x.start - t : t > x.end ? t - x.end : 0)
      if (d(l) < d(lines[best])) best = i
    })
    return best
  }
  return {
    removed: unique(removed.map(i => String(lineAt(uncut[i].middle))))
      .map(Number)
      .sort((a, b) => a - b),
    added,
    warnings: warnings.filter(w => RETRIM_REFUSES.some(re => re.test(w))),
  }
}

type Edge = "start" | "end"

interface Choice {
  range: number
  edge: Edge
  at: number
  keeps: number | null
  removes: number | null
  label: string
}

interface CutPlan {
  cuts: Span[]
  choices: Choice[]
  keeps: number[]
  recommended: boolean
}

const MAX_FAILING_SEAMS = 2

interface Failing {
  range: number
  edge: Edge
}

interface Reason {
  range: number | null
  edges: Edge[]
  text: string
}

const lineName = (i: number) => `line ${i + 1}`
const quote = (lines: readonly Cue[], i: number, name = lineName) => `${name(i)} «${lines[i].text}»`

function nearest(ranges: readonly Range[], line: number) {
  let best = 0
  ranges.forEach((r, k) => {
    const d = (x: Range) => (line < x.first ? x.first - line : line > x.last ? line - x.last : 0)
    if (d(r) < d(ranges[best])) best = k
  })
  const r = ranges[best]
  return { range: best, edges: [line - r.first <= r.last - line ? "start" : "end"] as Edge[] }
}

function choicesFor(
  { range: k, edge }: Failing,
  { lines, ranges, duration }: { lines: readonly Cue[]; ranges: readonly Range[]; duration: number },
): Choice[] {
  const { first, last } = ranges[k]
  const line = edge === "start" ? first : last
  const outer =
    edge === "start" ? (first === 0 ? 0 : lines[first].start) : last === lines.length - 1 ? duration : lines[last].end
  const inner = edge === "start" ? lines[first].end : lines[last].start
  const label = (keeps: boolean) =>
    edge === "start"
      ? keeps
        ? `cut from the end of line ${line + 1} (keeping it)`
        : `cut from the start of line ${line + 1} (cutting it)`
      : keeps
        ? `cut to the start of line ${line + 1} (keeping it)`
        : `cut to the end of line ${line + 1} (cutting it)`
  return [
    { range: k, edge, at: Number(inner.toFixed(3)), keeps: line, removes: null, label: label(true) },
    { range: k, edge, at: Number(outer.toFixed(3)), keeps: null, removes: line, label: label(false) },
  ]
}

function plansFor(
  failing: readonly Failing[],
  {
    lines,
    ranges,
    cuts,
    duration,
    simulate,
  }: Pick<JudgeInput, "lines" | "ranges"> & {
    cuts: readonly Span[]
    duration: number
    simulate: Simulate
  },
): CutPlan[] {
  const combos = failing
    .map(f => choicesFor(f, { lines, ranges, duration }))
    .reduce<Choice[][]>((acc, choices) => acc.flatMap(a => choices.map(c => [...a, c])), [[]])
  const valid = combos.flatMap(choices => {
    const next = cuts.map((x): Span => [x[0], x[1]])
    for (const c of choices) next[c.range][c.edge === "start" ? 0 : 1] = c.at
    if (!cutsInOrder(next)) return []
    const keeps = unique(choices.flatMap(c => (c.keeps === null ? [] : [String(c.keeps)]))).map(Number)
    const expected = inRanges(ranges)
    for (const k of keeps) expected.delete(k)
    if (ranges.some(({ first, last }) => keeps.filter(k => k >= first && k <= last).length > last - first)) return []
    const sim = simulate(next, keeps)
    if (sim.added.length || sim.warnings.length) return []
    if (sim.removed.length !== expected.size || sim.removed.some(i => !expected.has(i))) return []
    return [{ cuts: next, choices, keeps }]
  })
  if (!valid.length) return []
  const counts = valid.map(p => p.keeps.length)
  const keepsMost = valid[counts.indexOf(Math.max(...counts))]
  const cutsMost = valid[counts.indexOf(Math.min(...counts))]
  return [{ ...keepsMost, recommended: true }, ...(cutsMost === keepsMost ? [] : [{ ...cutsMost, recommended: false }])]
}

interface JudgeInput {
  lines: readonly Cue[]
  cues: readonly Cue[]
  ranges: readonly Range[]
  placed: ReturnType<typeof placeSeams>
  mixed: ReadonlySet<number>
  appleMixed: ReadonlySet<number>
  duration?: number
  simulate?: Simulate
  tool?: string
  name?: (line: number) => string
}

export function judgeProposal({
  lines,
  cues,
  ranges,
  placed,
  mixed,
  appleMixed,
  duration,
  simulate = cuts => simulateCut(cues, lines, cuts),
  tool = "retrim.ts --cut",
  name = lineName,
}: JudgeInput) {
  const reasons: Reason[] = []
  const end = duration ?? lines.at(-1)!.end
  if (placed.cuts.length !== ranges.length)
    reasons.push({
      range: null,
      edges: [],
      text: `planCuts gave ${placed.cuts.length} cuts for ${ranges.length} ranges`,
    })
  for (const s of placed.seams)
    if (s.at === null) {
      const r = ranges[s.cut]
      const line = s.edge === "start" ? r.first : r.last
      reasons.push({
        range: s.cut,
        edges: [s.edge],
        text: `the seam at the ${s.edge} of ${name(line)} found no pause: ${s.reason}`,
      })
    }
  const firstWord = (i: number) => normalizeWords(lines[i].text)[0]
  const lastWord = (i: number) => normalizeWords(lines[i].text).at(-1)
  for (const s of placed.seams) {
    if (s.at === null) continue
    const r = ranges[s.cut]
    const [episode, ad] = s.edge === "start" ? [r.first - 1, r.first] : [r.last + 1, r.last]
    const [before, after] = s.between.map(w => normalizeWords(w))
    const onBoundary =
      s.edge === "start"
        ? before.at(-1) === lastWord(episode) || after[0] === firstWord(ad)
        : before.at(-1) === lastWord(ad) || after[0] === firstWord(episode)
    if (!onBoundary)
      reasons.push({
        range: s.cut,
        edges: [s.edge],
        text: `the seam at the ${s.edge} of ${name(ad)} falls between «${s.between[0]}» and «${s.between[1]}», not where ${name(Math.min(episode, ad))} and ${name(Math.max(episode, ad))} meet`,
      })
  }
  ranges.forEach(({ first, last }, k) => {
    for (const [set, why] of [
      [mixed, "marked with --mixed"],
      [appleMixed, "Apple's episode text goes on with its words"],
    ] as const)
      for (const line of new Set([first, last]))
        if (set.has(line))
          reasons.push({
            range: k,
            edges: [...(line === first ? ["start" as const] : []), ...(line === last ? ["end" as const] : [])],
            text: `${name(line)} also holds episode words (${why})`,
          })
  })
  if (placed.cuts.length === ranges.length) {
    const sim = simulate(placed.cuts)
    const expected = inRanges(ranges)
    for (const i of sim.removed)
      if (!expected.has(i))
        reasons.push({
          ...nearest(ranges, i),
          text: `${tool} would remove ${quote(lines, i, name)}, which is not part of the ad`,
        })
    for (const i of expected)
      if (!sim.removed.includes(i))
        reasons.push({ ...nearest(ranges, i), text: `${tool} would leave the ad's ${quote(lines, i, name)}` })
    for (const text of sim.added) {
      const from = lines.findIndex(l => l.text.includes(text))
      reasons.push({
        ...(from === -1 ? { range: null, edges: [] } : nearest(ranges, from)),
        text: `${tool} would split a line, leaving «${text}»`,
      })
    }
    for (const w of sim.warnings) reasons.push({ range: null, edges: [], text: `${tool} would warn: ${w}` })
  }

  const texts = unique(reasons.map(r => r.text))
  const none = { reasons: texts, cuts: placed.cuts, plans: [] as CutPlan[] }
  if (!reasons.length) return { ...none, verdict: CAN_CUT }
  const failing = new Map<string, Failing>()
  for (const r of reasons) {
    if (r.range === null) return { ...none, verdict: NO_SAFE_CUT }
    for (const edge of r.edges) failing.set(`${r.range}:${edge}`, { range: r.range, edge })
  }
  if (placed.cuts.length !== ranges.length) return { ...none, verdict: NO_SAFE_CUT }
  if (failing.size > MAX_FAILING_SEAMS)
    return {
      ...none,
      reasons: [...texts, `${failing.size} seams fail, more than ${MAX_FAILING_SEAMS}: better left in than cut wrong`],
      verdict: NO_SAFE_CUT,
    }
  const plans = plansFor([...failing.values()], { lines, ranges, cuts: placed.cuts, duration: end, simulate })
  return plans.length >= 2 ? { ...none, plans, verdict: TWO_CUTS } : { ...none, verdict: NO_SAFE_CUT }
}

export const unplacedAppleAds = (ads: readonly AppleAd[] | null) =>
  (ads ?? []).flatMap((ad, i) => (ad.inOurs === null && ad.adjacent !== true ? [{ n: i + 1, ad }] : []))

export function verdictProblems({
  edges,
  hits,
  notAd,
  appleAds: ads,
  appleOk,
}: {
  edges: { head: number; tail: number }
  hits: readonly Hit[]
  notAd: readonly number[]
  appleAds: readonly AppleAd[] | null
  appleOk: readonly number[]
}) {
  const problems: string[] = []
  for (const [name, seconds] of [
    ["start", edges.head],
    ["end", edges.tail],
  ] as const)
    if (seconds > EDGE_SILENCE_MAX_SECONDS)
      problems.push(
        `the ${name} has ${seconds}s without captions, more than ${EDGE_SILENCE_MAX_SECONDS}s: no telling whether it holds an ad`,
      )
  for (const h of hits)
    if (h.phrases.length && !notAd.includes(h.line))
      problems.push(
        `line ${h.line} has ad phrases (${h.phrases.join(", ")}) and is not named with --not-ad: «${h.text}»`,
      )
  for (const n of notAd)
    if (!hits.some(h => h.line === n)) problems.push(`--not-ad line ${n} has no ad phrase or web address`)
  const unplaced = unplacedAppleAds(ads)
  for (const { n, ad } of unplaced)
    if (!appleOk.includes(n))
      problems.push(
        `Apple ad ${n} (${ad.hits.join(", ")}) is ${ad.adjacent === null ? "not located" : "not adjacent"} in our copy and is not named with --apple-ok ${n}`,
      )
  for (const n of appleOk)
    if (!unplaced.some(u => u.n === n))
      problems.push(`--apple-ok ${n}: Apple ad ${n} is neither not adjacent nor not located`)
  return problems
}

export interface Proposal {
  lines: Cue[]
  ranges: Range[]
  cuts: Span[]
  plans: CutPlan[]
  verdict: string
}

const near = (a: number, b: number) => Math.abs(a - b) <= SAME_CUT_SECONDS

export function chosenPlan(proposal: Proposal, adCuts: readonly Span[]) {
  const sorted = [...adCuts].sort((a, b) => a[0] - b[0])
  const offered =
    proposal.verdict === CAN_CUT
      ? [{ cuts: proposal.cuts, keeps: [] as number[] }]
      : proposal.verdict === TWO_CUTS
        ? proposal.plans
        : []
  return (
    offered.find(
      p =>
        p.cuts.length === sorted.length && p.cuts.every(([s, e], k) => near(s, sorted[k][0]) && near(e, sorted[k][1])),
    ) ?? null
  )
}

export function cutProblems({
  proposal,
  adCuts,
  texts,
  warnings,
}: {
  proposal: Proposal
  adCuts: readonly Span[]
  texts: readonly string[]
  warnings: readonly string[]
}) {
  const { lines, ranges } = proposal
  const problems: string[] = []
  const chosen = chosenPlan(proposal, adCuts)
  if (!chosen)
    return [
      `index.json's adCuts ${[...adCuts]
        .sort((a, b) => a[0] - b[0])
        .map(([s, e]) => `${s}–${e}`)
        .join(", ")} are not a cut --propose offered`,
    ]
  const expected = inRanges(ranges)
  for (const k of chosen.keeps) expected.delete(k)
  const { removed, added } = diffTexts(
    lines.map(l => l.text),
    texts,
  )
  for (const i of removed)
    if (!expected.has(i)) problems.push(`retrim.ts removed ${quote(lines, i)}, which --propose did not`)
  for (const i of expected)
    if (!removed.includes(i)) problems.push(`retrim.ts left ${quote(lines, i)}, which --propose cut`)
  for (const t of added) problems.push(`retrim.ts split a line, leaving «${t}»`)
  for (const w of warnings) if (RETRIM_REFUSES.some(re => re.test(w))) problems.push(`retrim.ts warned: ${w}`)
  return problems
}

export function declaredFromIngestLog(text: string) {
  const m = text.match(/measured (\d+(?:\.\d+)?)s \/ feed declares (\d+(?:\.\d+)?)s/)
  return m ? { measured: Number(m[1]), declared: Number(m[2]) } : null
}

interface AdCheckArgs {
  slug: string
  captions: "csv" | "source"
  audio: string | null
  propose: string | null
  shipped: boolean
  mixed: number[]
  verdict: Verdict | null
  notAd: number[]
  appleOk: number[]
}

export function parseAdCheckArgs(argv: readonly string[]): AdCheckArgs {
  const args: Partial<AdCheckArgs> & { mixed: number[]; notAd: number[]; appleOk: number[] } = {
    captions: "csv",
    audio: null,
    propose: null,
    shipped: false,
    verdict: null,
    mixed: [],
    notAd: [],
    appleOk: [],
  }
  const value = (i: number, flag: string) => {
    const v = argv[i]
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`)
    return v
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--captions") {
      const v = value(++i, a)
      if (v !== "source" && v !== "csv") throw new Error("--captions takes source or csv")
      args.captions = v
    } else if (a === "--audio") args.audio = value(++i, a)
    else if (a === "--propose") args.propose = value(++i, a)
    else if (a === "--shipped") args.shipped = true
    else if (a === "--verdict") {
      const v = value(++i, a)
      if (!VERDICTS.includes(v as Verdict)) throw new Error(`--verdict takes ${VERDICTS.join(", ")}`)
      args.verdict = v as Verdict
    } else if (a === "--mixed" || a === "--not-ad" || a === "--apple-ok") {
      const list = a === "--mixed" ? args.mixed : a === "--not-ad" ? args.notAd : args.appleOk
      if (!/^\d+(,\d+)*$/.test(argv[i + 1] ?? "")) throw new Error(`${a} needs numbers`)
      while (/^\d+(,\d+)*$/.test(argv[i + 1] ?? "")) list.push(...argv[++i].split(",").map(Number))
    } else if (!a.startsWith("--") && !args.slug) args.slug = a
    else throw new Error(`Unrecognized argument: ${a}`)
  }
  if (!args.slug) throw new Error("Missing slug")
  if (args.propose && args.verdict) throw new Error("--propose and --verdict are separate runs")
  if (args.mixed.length && !args.propose) throw new Error("--mixed goes with --propose")
  if (args.shipped && (!args.propose || args.captions !== "csv" || args.audio))
    throw new Error("--shipped goes with --propose, on the episode's own index.csv and index.mp3")
  if (args.propose?.includes(":") && !args.shipped) throw new Error("A range starting at a word needs --shipped")
  if (args.notAd.length && args.verdict !== "none") throw new Error("--not-ad goes with --verdict none")
  if (args.appleOk.length && args.verdict !== "none") throw new Error("--apple-ok goes with --verdict none")
  if (args.verdict && (args.captions !== "csv" || args.audio))
    throw new Error("A verdict is written only for the episode's own index.csv and index.mp3")
  return args as AdCheckArgs
}
