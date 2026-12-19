import { promptText } from "../../shared/language.ts"
import {
  type CutJoin,
  SEAM_DEFAULTS,
  type SilenceLevel,
  normalizeWords,
  shiftSeconds,
  unshiftSeconds,
} from "./ad-cuts.ts"
import type { Span } from "./silence.ts"
import { extractJson } from "./translate-prompt.ts"
import { type Cue, type Sentence, timestampToSeconds } from "./vtt-to-sentences.ts"
import type { TimedWord } from "./whisper-words.ts"

export const CATEGORIES = ["sponsor", "sponsor_mention", "self_promo"] as const

type SponsorCategory = (typeof CATEGORIES)[number]

interface SponsorEvidence {
  url: string | null
  code: string | null
  phrase: string | null
}

export interface SponsorSegment {
  category: SponsorCategory
  brand: string
  confidence: number
  evidence: SponsorEvidence
  beforeLine: number | null
  beforeText: string | null
  afterLine: number | null
  afterText: string | null
  reason: string
}

interface HeardWord {
  text: string
  start?: number
  end: number
}

type SeamEdge = "start" | "end"

export type SeamPlacement =
  | { at: null; reason: string }
  | { at: number; how: "silence" | "word" | "apple"; level?: string; between: [string, string]; gap: number[] }

export interface SeamRequest {
  edge: SeamEdge
  near: number
  sentence: string
  sentenceEdge: number | null
}

export type MoveSeam = (request: SeamRequest) => SeamPlacement

export interface PlannedSponsorCut extends Omit<SponsorSegment, "reason"> {
  cut: Span | null
  join: CutJoin | null
  delivered: number[] | null
  appleSkip: [number, number | null] | null
  reason: string | null
  seams?: ({ edge: SeamEdge; apple: number } & SeamPlacement)[]
}

export const SPONSOR_LIMITS = {
  minConfidence: 0.8,
  minSeconds: 15,
  maxSeconds: 180,
  padSeconds: 0.25,
  searchSeconds: 20,
  maxSeamShiftSeconds: 2.5,
}

export const SPONSORS_FILE = "sponsors.json"

export const SYSTEM_PROMPT =
  promptText(`You read the verbatim English captions of a whole podcast episode and find the ads and promotions the hosts read inside the show. Paid ads are cut out of the audio, so the edges of each must fall on the conversation itself.

Input:

- <captions>: one line per caption, "[line number] minutes:seconds text". They come from a speech recognizer (whisper), which mishears brand names and now and then drops a whole sentence.
- <apple> (when there is one): Apple Podcasts' own transcript, one sentence per line, "[minutes:seconds] text". It is cleaned up; use it to understand what whisper dropped or misheard. Copy beforeText and afterText from <captions> only.

Each stretch is one of:

- "sponsor": an ad another company paid for: it presents the sponsor's product, sends listeners to a web address or gives a code. Everything introduced by "This episode is brought to you by …", "presenting sponsor" or "supporting sponsor" counts. Several ads in a row with no conversation between them are one stretch; brand then lists them all, joined with " / ".
- "sponsor_mention": one or two sentences that only name sponsors without presenting them, such as "Thanks to our sponsors X, Y and Z" at the start.
- "self_promo": the show promoting itself: its newsletter, membership, courses, events or other shows, or asking listeners to subscribe or rate. A guest asking listeners to buy or look at their own book or product counts too.

Do not report companies and products the conversation is about (Shopify in a talk about engineering), guests introducing their own company, or a host mentioning their own work in passing.

Mark each stretch by the last sentence of conversation before it and the first one after it; the stretch is what lies between:

- beforeLine / beforeText: the line number of the last sentence of conversation before the read, and that sentence copied exactly from the line. Lead-ins ("This episode is brought to you by …", "Real quick message and then we'll jump back in.", "Before we continue …") belong to the read. Both are null when the read opens the episode with no conversation before it.
- afterLine / afterText: the same for the first sentence of conversation after the read. Lead-outs ("Now back to the episode.", "And now, back to my conversation with …") and a web address repeated at the end belong to the read, and this sentence never holds the read's brand, web address or code. Both are null when the read closes the episode.
- One line can be half conversation and half read: give that line's number, and copy only the sentence of conversation.
- A copied sentence appears in its line exactly as written, capitals and punctuation included, and is one sentence only.

Other fields:

- brand: the brand's name, spelled correctly.
- evidence: url, code and phrase are copied from the captions: a web address ("workos.com", "dive.club/jitter"), a discount code, an ad phrase ("brought to you by", "use code"); null for each that is missing.
- confidence: 0 to 1, how sure you are that the stretch is of this category and that both sentences are conversation.
- reason: one sentence in {{language}} on the evidence.

With nothing to report, segments is empty.`)

const nullable = (type: string) => ({ anyOf: [{ type }, { type: "null" }] })

export const SPONSOR_SCHEMA = {
  type: "object",
  properties: {
    segments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          category: { type: "string", enum: CATEGORIES },
          brand: { type: "string" },
          beforeLine: nullable("integer"),
          beforeText: nullable("string"),
          afterLine: nullable("integer"),
          afterText: nullable("string"),
          evidence: {
            type: "object",
            properties: { url: nullable("string"), code: nullable("string"), phrase: nullable("string") },
            required: ["url", "code", "phrase"],
            additionalProperties: false,
          },
          confidence: { type: "number" },
          reason: { type: "string" },
        },
        required: [
          "category",
          "brand",
          "beforeLine",
          "beforeText",
          "afterLine",
          "afterText",
          "evidence",
          "confidence",
          "reason",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["segments"],
  additionalProperties: false,
}

const clock = (seconds: number) => {
  const whole = Math.floor(seconds)
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`
}

export function buildSponsorPrompt({
  rows,
  apple,
}: {
  rows: readonly Sentence[]
  apple?: readonly Pick<Cue, "start" | "text">[] | null
}) {
  const captions = rows.map((r, i) => `[${i + 1}] ${clock(timestampToSeconds(r.startTime))} ${r.text}`)
  const parts = ["<captions>", ...captions, "</captions>"]
  if (apple?.length) parts.push("", "<apple>", ...apple.map(s => `[${clock(s.start)}] ${s.text}`), "</apple>")
  return parts.join("\n")
}

const isLine = (n: unknown, count: number) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= count
const optionalText = (v: unknown) => v === null || typeof v === "string"

type ReplySegment = Partial<Omit<SponsorSegment, "evidence">> & { evidence?: Partial<SponsorEvidence> | null }

export function parseSponsorReply(raw: unknown, lineCount: number): SponsorSegment[] {
  const parsed = (typeof raw === "string" ? extractJson(raw) : raw) as { segments?: unknown } | null
  if (!Array.isArray(parsed?.segments)) throw new Error("reply has no segments array")
  return (parsed.segments as ReplySegment[]).map((s, k): SponsorSegment => {
    const where = `segment ${k + 1}`
    if (!(CATEGORIES as readonly unknown[]).includes(s.category))
      throw new Error(`${where}: unknown category ${JSON.stringify(s.category)}`)
    if (typeof s.brand !== "string" || !s.brand.trim()) throw new Error(`${where}: no brand`)
    for (const side of ["before", "after"] as const) {
      const line = s[`${side}Line` as const]
      const text = s[`${side}Text` as const]
      if (line === null && text === null) continue
      if (!isLine(line, lineCount)) throw new Error(`${where}: ${side}Line ${JSON.stringify(line)} is not a line`)
      if (typeof text !== "string" || !text.trim()) throw new Error(`${where}: ${side}Text is empty`)
    }
    if (typeof s.confidence !== "number" || s.confidence < 0 || s.confidence > 1)
      throw new Error(`${where}: confidence ${JSON.stringify(s.confidence)}`)
    const evidence = s.evidence ?? {}
    if (!(["url", "code", "phrase"] as const).every(key => optionalText(evidence[key] ?? null)))
      throw new Error(`${where}: evidence fields must be text or null`)
    return {
      category: s.category as SponsorCategory,
      brand: s.brand.trim(),
      confidence: s.confidence,
      evidence: { url: evidence.url ?? null, code: evidence.code ?? null, phrase: evidence.phrase ?? null },
      beforeLine: s.beforeLine ?? null,
      beforeText: s.beforeText ?? null,
      afterLine: s.afterLine ?? null,
      afterText: s.afterText ?? null,
      reason: typeof s.reason === "string" ? s.reason : "",
    }
  })
}

const spaced = (tokens: readonly string[]) => ` ${tokens.join(" ")} `
const holds = (haystack: readonly string[], needle: string) => {
  const n = normalizeWords(needle)
  return n.length > 0 && spaced(haystack).includes(spaced(n))
}

function locateInLine(lineText: string, sentence: string) {
  const raw = [...lineText.matchAll(/\S+/g)].map(m => ({
    from: m.index,
    to: m.index + m[0].length,
    norm: normalizeWords(m[0]),
  }))
  const tokens = raw.flatMap((w, r) => w.norm.map(t => ({ t, r })))
  const target = normalizeWords(sentence)
  if (!target.length) return null
  for (let i = 0; i + target.length <= tokens.length; i++)
    if (target.every((t, k) => tokens[i + k].t === t)) {
      const first = raw[tokens[i].r]
      const last = raw[tokens[i + target.length - 1].r]
      return { text: lineText.slice(first.from, last.to), from: first.from, to: last.to }
    }
  return null
}

const CONTEXT_WORDS = 8
const LOOK_WORDS = 11

const alike = (a: string, b: string | undefined) => a === b || `${a}s` === b || `${b}s` === a

const editDistance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, k) => k)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let k = 1; k <= b.length; k++)
      next[k] = Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

const heardAlike = (a: string, b: string) =>
  alike(a, b) || (Math.min(a.length, b.length) >= 5 && (a.endsWith(b) || b.endsWith(a) || editDistance(a, b) <= 2))

const inOrder = (a: readonly string[], b: readonly string[], same: (x: string, y: string) => boolean = alike) => {
  const row = new Array(b.length + 1).fill(0)
  for (const x of a) {
    let diagonal = 0
    for (let k = 1; k <= b.length; k++) {
      const above = row[k]
      row[k] = same(x, b[k - 1]) ? diagonal + 1 : Math.max(row[k], row[k - 1])
      diagonal = above
    }
  }
  return row[b.length]
}

function locateInApple(
  tokens: readonly { t: string; word: TimedWord }[],
  sentence: string,
  edge: SeamEdge,
  { from, to, near }: { from: number; to: number; near: number },
) {
  const target = normalizeWords(sentence)
  const context = edge === "end" ? target.slice(-CONTEXT_WORDS) : target.slice(0, CONTEXT_WORDS)
  const anchor = edge === "end" ? context.at(-1) : context[0]
  const need = Math.min(3, context.length)
  const found: { time: number; score: number; distance: number }[] = []
  tokens.forEach((tok, j) => {
    if (!alike(tok.t, anchor)) return
    const time = edge === "end" ? tok.word.end : tok.word.start
    if (time < from || time > to) return
    const around =
      edge === "end" ? tokens.slice(Math.max(0, j - LOOK_WORDS + 1), j + 1) : tokens.slice(j, j + LOOK_WORDS)
    const score = inOrder(
      context,
      around.map(x => x.t),
    )
    if (score >= need) found.push({ time, score, distance: Math.abs(time - near) })
  })
  found.sort((a, b) => b.score - a.score || a.distance - b.distance)
  return found[0]?.time ?? null
}

const round = (t: number) => Number(t.toFixed(3))

function locateInHeard(words: readonly HeardWord[], sentence: string, edge: SeamEdge, near: number) {
  const tokens = words.flatMap((w, i) => normalizeWords(w.text).map(t => ({ t, i })))
  const target = normalizeWords(sentence)
  const context = edge === "start" ? target.slice(-CONTEXT_WORDS) : target.slice(0, CONTEXT_WORDS)
  if (!context.length) return null
  const anchor = edge === "start" ? context.at(-1)! : context[0]
  const need = Math.min(3, context.length)
  const found: { word: number; score: number; distance: number }[] = []
  tokens.forEach((tok, j) => {
    if (!heardAlike(tok.t, anchor)) return
    if (edge === "start" ? tokens[j + 1]?.i === tok.i : tokens[j - 1]?.i === tok.i) return
    const around =
      edge === "start" ? tokens.slice(Math.max(0, j - LOOK_WORDS + 1), j + 1) : tokens.slice(j, j + LOOK_WORDS)
    const score = inOrder(
      context,
      around.map(x => x.t),
      heardAlike,
    )
    if (score >= need) found.push({ word: tok.i, score, distance: Math.abs(words[tok.i].end - near) })
  })
  found.sort((a, b) => b.score - a.score || a.distance - b.distance)
  return found[0]?.word ?? null
}

const PAUSE_TOLERANCE = 0.05
const LONGEST_WORD = 0.6

function pauseIn(gap: Span, nextStart: number, silence: readonly SilenceLevel[]) {
  for (const { level, ranges } of silence) {
    const range = ranges
      .filter(([a, b]) => b > gap[0] && a <= nextStart + PAUSE_TOLERANCE)
      .sort((x, y) => x[0] - y[0])[0]
    if (range) return { range, level }
  }
  return null
}

export function placeSponsorSeam(
  {
    edge,
    near,
    sentence,
    sentenceEdge = null,
    words: heard,
    silence,
  }: Omit<SeamRequest, "sentenceEdge"> & {
    sentenceEdge?: number | null
    words: readonly HeardWord[]
    silence: readonly SilenceLevel[]
  },
  limits = SPONSOR_LIMITS,
): SeamPlacement {
  const side = edge === "start" ? "the end of the sentence before" : "the start of the sentence after"
  const words = heard.filter(w => normalizeWords(w.text).length)
  const i = locateInHeard(words, sentence, edge, near)
  if (i === null) return { at: null, reason: `whisper did not recognize ${side} here` }
  const last = edge === "start" ? i : i - 1
  if (last < 0 || last + 1 >= words.length) return { at: null, reason: `${side} is at the edge of what whisper heard` }
  const gap: Span = [words[last].end, words[last + 1].end]
  const nextStart = words[last + 1].start ?? Math.max(gap[0], gap[1] - LONGEST_WORD)
  const pause = pauseIn(gap, nextStart, silence)
  let at = gap[0]
  if (pause) {
    const lo = Math.max(pause.range[0], gap[0])
    const hi = Math.min(pause.range[1], gap[1])
    const middle = (lo + hi) / 2
    const pull = SEAM_DEFAULTS.pullIntoSilence
    at = edge === "start" ? Math.max(hi - pull, middle) : Math.min(lo + pull, middle)
  }
  if (Math.abs(at - near) > limits.maxSeamShiftSeconds)
    return {
      at: null,
      reason: `whisper puts the seam at ${at.toFixed(2)}s, more than ${limits.maxSeamShiftSeconds}s from Apple's ${near.toFixed(2)}s`,
    }
  if (!pause && sentenceEdge !== null) at = edge === "start" ? Math.max(at, sentenceEdge) : Math.min(at, sentenceEdge)
  return {
    at: round(at),
    how: pause ? "silence" : at === gap[0] ? "word" : "apple",
    ...(pause ? { level: pause.level } : {}),
    between: [words[last].text, words[last + 1].text],
    gap: gap.map(round),
  }
}

export const sentencesInRows = (
  segment: Pick<SponsorSegment, "beforeLine" | "beforeText" | "afterLine" | "afterText">,
  rows: readonly Sentence[],
) =>
  (
    [
      [segment.beforeLine, segment.beforeText],
      [segment.afterLine, segment.afterText],
    ] as const
  ).every(([line, text]) => line === null || Boolean(rows[line - 1] && locateInLine(rows[line - 1].text, text!)))

const CATEGORY_REASON: Record<Exclude<SponsorCategory, "sponsor">, string> = {
  sponsor_mention: "only names the sponsors, not cut",
  self_promo: "the show's own promotion, not cut",
}

export function planSponsorCuts({
  rows,
  segments,
  appleWords,
  sameDelivery,
  adCuts = [],
  duration,
  limits = SPONSOR_LIMITS,
  moveSeam = null,
}: {
  rows: readonly Sentence[]
  segments: readonly SponsorSegment[]
  appleWords?: readonly TimedWord[] | null
  sameDelivery: boolean
  adCuts?: readonly Span[]
  duration: number
  limits?: typeof SPONSOR_LIMITS
  moveSeam?: MoveSeam | null
}): PlannedSponsorCut[] {
  const { minConfidence, minSeconds, maxSeconds, padSeconds, searchSeconds } = limits
  const tokens = (appleWords ?? []).flatMap(word => normalizeWords(word.text).map(t => ({ t, word })))
  const starts = rows.map(r => timestampToSeconds(r.startTime))
  const ends = rows.map(r => timestampToSeconds(r.endTime))
  const taken: Span[] = []

  return segments.map((segment): PlannedSponsorCut => {
    const before = segment.beforeLine === null ? null : segment.beforeLine - 1
    const after = segment.afterLine === null ? null : segment.afterLine - 1
    const from = before ?? -1
    const to = after ?? rows.length
    const out: PlannedSponsorCut = {
      ...segment,
      cut: null,
      join: null,
      delivered: null,
      appleSkip: null,
      reason: null,
    }
    const skip = (reason: string) => ({ ...out, reason })

    if (segment.category !== "sponsor") return skip(CATEGORY_REASON[segment.category])
    if (before !== null && after !== null && before >= after)
      return skip("the sentence before does not come before the sentence after")
    if (taken.some(([a, b]) => from <= b && to >= a)) return skip("overlaps a read already to be cut")
    if (segment.confidence < minConfidence) return skip(`confidence ${segment.confidence} is under ${minConfidence}`)

    const { url, code, phrase } = segment.evidence
    if (!url && !code && !phrase)
      return skip("the evidence is only a brand name, with no address, code or sponsor phrase")
    const between = rows.slice(Math.max(0, from), Math.min(rows.length, to + 1)).flatMap(r => normalizeWords(r.text))
    const absent = [url, code, phrase].filter((e): e is string => Boolean(e)).filter(e => !holds(between, e))
    if (absent.length) return skip(`evidence not found in these captions: ${absent.join(", ")}`)

    const inBefore = before === null ? null : locateInLine(rows[before].text, segment.beforeText!)
    if (before !== null && !inBefore) return skip(`the sentence before is not on line ${before + 1}`)
    const inAfter = after === null ? null : locateInLine(rows[after].text, segment.afterText!)
    if (after !== null && !inAfter) return skip(`the sentence after is not on line ${after + 1}`)

    const marks = [...segment.brand.split("/").map(b => b.trim()), url, code].filter((m): m is string => Boolean(m))
    for (const [side, located] of [
      ["the sentence before", inBefore],
      ["the sentence after", inAfter],
    ] as const) {
      const named = located && marks.find(m => holds(normalizeWords(located.text), m))
      if (named) return skip(`${side} still carries “${named}” from this read`)
    }

    if (!sameDelivery || !tokens.length)
      return skip("no Apple word times for this delivery of the episode, so nowhere to place the cut")
    const raw = (t: number) => unshiftSeconds(t, adCuts)
    const around = (i: number, near: number) => ({
      from: raw(starts[i]) - searchSeconds,
      to: raw(ends[i]) + searchSeconds,
      near,
    })
    const appleBefore =
      before === null ? null : locateInApple(tokens, segment.beforeText!, "end", around(before, raw(ends[before])))
    const appleAfter =
      after === null ? null : locateInApple(tokens, segment.afterText!, "start", around(after, raw(starts[after])))
    if ((before !== null && appleBefore === null) || (after !== null && appleAfter === null))
      return skip("the sentence before or after is not in Apple's transcript")
    const shiftedBefore = before === null ? null : shiftSeconds(appleBefore!, adCuts)
    const shiftedAfter = after === null ? null : shiftSeconds(appleAfter!, adCuts)
    if ((before !== null && shiftedBefore === null) || (after !== null && shiftedAfter === null))
      return skip("the sentence before or after falls inside an ad already cut, in Apple's transcript")
    const cut: Span = [
      before === null ? 0 : round(shiftedBefore! + padSeconds),
      after === null ? duration : round(shiftedAfter! - padSeconds),
    ]
    const seams: NonNullable<PlannedSponsorCut["seams"]> = []
    if (moveSeam)
      for (const [edge, k, line, sentence] of [
        ["start", 0, before, segment.beforeText],
        ["end", 1, after, segment.afterText],
      ] as const) {
        if (line === null) continue
        const sentenceEdge = round((edge === "start" ? shiftedBefore : shiftedAfter)!)
        const moved = moveSeam({ edge, near: cut[k], sentence: sentence!, sentenceEdge })
        seams.push({ edge, apple: cut[k], ...moved })
        if (moved.at !== null) cut[k] = moved.at
      }

    const length = cut[1] - cut[0]
    if (!(length >= minSeconds && length <= maxSeconds))
      return skip(`length ${length.toFixed(1)}s is not between ${minSeconds}s and ${maxSeconds / 60} min`)
    if (before !== null && starts[before] >= cut[0])
      return skip(`line ${before + 1}, the sentence before, starts inside the cut`)
    if (after !== null && ends[after] <= cut[1])
      return skip(`line ${after + 1}, the sentence after, ends inside the cut`)

    taken.push([from, to])
    return {
      ...out,
      cut,
      join: {
        cut,
        before: before === null ? null : { line: before, text: rows[before].text.slice(0, inBefore!.to) },
        after: after === null ? null : { line: after, text: rows[after].text.slice(inAfter!.from) },
      },
      delivered: cut.map(t => round(unshiftSeconds(t, adCuts))),
      appleSkip: [before === null ? 0 : round(appleBefore!), after === null ? null : round(appleAfter!)],
      ...(moveSeam ? { seams } : {}),
    }
  })
}

export const appleSentencesOutside = <S extends Pick<Cue, "start" | "end">>(
  sentences: readonly S[],
  skips: readonly (readonly [number, number | null])[],
) =>
  sentences.filter(s => {
    const middle = (s.start + s.end) / 2
    return !skips.some(([a, b]) => middle > a && (b === null || middle < b))
  })
