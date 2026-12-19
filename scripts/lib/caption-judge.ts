import { promptText } from "../../shared/language.ts"
import { normalizedReading } from "./transcript-diff.ts"

export interface Finding {
  target: number
  span: string
  start: number
  end: number
  replacement: string
  kind: string
  confidence: string
  zhFollows: boolean
  reason: string
}

export interface KeptSpot {
  target: number
  start: number
  end: number
  reason: string
  proposed: string | null
}

interface AgreedSpot {
  span: string
  start: number
  end: number
  youtube: string
  apple: string
}

interface AgreedTarget {
  en: string
  zh?: string | null
  prev?: string | null
  next?: string | null
  spots: AgreedSpot[]
}

type Rejected = { entry: unknown; problem: string }

export const KINDS = ["misheard", "spelling"]
export const CONFIDENCES = ["high", "medium", "low"]

export const SYSTEM_PROMPT =
  promptText(`You check the verbatim English captions of a podcast episode. They come from a speech recognizer (whisper), which now and then hears a word as another that sounds alike and makes no sense there. Find those places.

Each line gives you:

- EN: the caption as it is.
- TR (when there is one): the {{language}} translation made from this English earlier. Translators often follow what the speaker meant, so a translation that disagrees with the English often means the English was misheard. Example: EN "He was a cereal entrepreneur" with a translation that says "a serial entrepreneur": the word was serial.
- YouTube, Apple (when they differ): how two other, independent recognizers read this place. "heard X" means they heard other words; "nothing here for X" means they have no such words at this place.
  - YouTube is a verbatim automatic caption.
  - Apple is a cleaned-up version that leaves out fillers, repetitions and false starts on purpose, so Apple alone having nothing for a word does not show the word is extra.
  - Both are often wrong. Take their reading only when it is clearly more natural and sensible in context; when both readings make sense, EN stands.
  - Both agreeing does not make them right: a homophone fools every recognizer at once. Example: "hole" said about golf, which both heard as "whole".

Report two kinds:

- kind = "misheard": a wrong word. A word the recognizer added and the speaker never said counts too: span takes the words next to it, and replacement is the same stretch without it.
- kind = "spelling": a person's, product's or other proper name that has a standard spelling.

Do not report: more or fewer fillers, stutters, repetitions or verbal habits (you know, like, kind of); the speaker's own grammar slips, colloquial wording and unfinished sentences, which are what was said; differences in punctuation, capitals, hyphens or contractions, except in proper names; places that could merely be put better.

Most lines are right. When unsure, do not report.

Fields:

- line: the line number.
- span: a stretch copied exactly from that line's EN, occurring only once in the line, because code finds the place with it. Keep to the wrong words; add neighboring words only when they alone are not unique.
- replacement: what the span should become, in the capitals and punctuation of the original.
- confidence: "high" when the translation, the context or another recognizer gives clear evidence; "medium" when likely; "low" when it only sounds off, which is never applied.
- zhFollows: true when TR was made from the wrong words in span and must be translated again after the fix; false when TR already says what was meant or there is no TR. In the example above, "a serial entrepreneur" is false and "a breakfast-cereal entrepreneur" is true.
- reason: one sentence in {{language}} on the evidence.

With nothing to report, findings is empty.`)

const FINDING_SCHEMA = {
  type: "object",
  properties: {
    line: { type: "integer" },
    span: { type: "string" },
    replacement: { type: "string" },
    kind: { type: "string", enum: KINDS },
    confidence: { type: "string", enum: CONFIDENCES },
    zhFollows: { type: "boolean" },
    reason: { type: "string" },
  },
  required: ["line", "span", "replacement", "kind", "confidence", "zhFollows", "reason"],
  additionalProperties: false,
}

export const JUDGE_SCHEMA = {
  type: "object",
  properties: { findings: { type: "array", items: FINDING_SCHEMA } },
  required: ["findings"],
  additionalProperties: false,
}

export const AGREED_SCHEMA = {
  type: "object",
  properties: {
    findings: { type: "array", items: FINDING_SCHEMA },
    kept: {
      type: "array",
      items: {
        type: "object",
        properties: { line: { type: "integer" }, span: { type: "string" }, reason: { type: "string" } },
        required: ["line", "span", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["findings", "kept"],
  additionalProperties: false,
}

export const SOURCE_NAMES: Record<string, string> = { youtube: "YouTube", apple: "Apple" }

const formatHeard = ({ source, span, heard }) => {
  const name = SOURCE_NAMES[source] ?? source
  return heard ? `   ${name}: heard "${heard}" for "${span}"` : `   ${name}: nothing here for "${span}"`
}

const formatTarget = (target, n) => {
  const rows = [`${n}. EN: ${target.en}`]
  if (target.zh) rows.push(`   TR: ${target.zh}`)
  for (const heard of target.heard ?? []) rows.push(formatHeard(heard))
  return rows.join("\n")
}

export function buildJudgePrompt({ context, targets }) {
  const numbered = targets.map((t, i) => formatTarget(t, i + 1)).join("\n")
  if (!context.length) return `<lines>\n${numbered}\n</lines>`
  return [
    "<context>",
    "The lines just before, for context only: do not check them or put them in the output.",
    ...context.map(t => t.en),
    "</context>",
    "",
    "<lines>",
    numbered,
    "</lines>",
  ].join("\n")
}

const occurrences = (text, part) => {
  let count = 0
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) count++
  return count
}

function validate(
  entry,
  targets: { en: string }[],
): { finding: Finding; problem?: undefined } | { problem: string; finding?: undefined } {
  if (!entry || typeof entry !== "object") return { problem: "not an object" }
  const { line, span, replacement, kind, confidence, zhFollows, reason } = entry
  if (!Number.isInteger(line) || line < 1 || line > targets.length) return { problem: `line ${line} out of range` }
  const text = targets[line - 1].en
  if (typeof span !== "string" || !span) return { problem: "span missing" }
  const count = occurrences(text, span)
  if (count === 0) return { problem: "span is not in the line" }
  if (count > 1) return { problem: "span occurs more than once in the line" }
  if (typeof replacement !== "string" || !replacement.trim()) return { problem: "replacement missing" }
  if (replacement === span) return { problem: "replacement equals span" }
  if (!KINDS.includes(kind)) return { problem: `unknown kind ${kind}` }
  if (!CONFIDENCES.includes(confidence)) return { problem: `unknown confidence ${confidence}` }
  if (typeof zhFollows !== "boolean") return { problem: "zhFollows must be true or false" }
  const start = text.indexOf(span)
  return {
    finding: {
      target: line - 1,
      span,
      start,
      end: start + span.length,
      replacement,
      kind,
      confidence,
      zhFollows,
      reason: typeof reason === "string" ? reason.trim() : "",
    },
  }
}

export function parseJudgeReply(parsed, targets: { en: string }[]) {
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.findings))
    throw new Error('expected {"findings": [...]}')
  const findings: Finding[] = []
  const rejected: Rejected[] = []
  for (const entry of parsed.findings) {
    const { finding, problem } = validate(entry, targets)
    if (finding) findings.push(finding)
    else rejected.push({ entry, problem: problem! })
  }
  return { findings, rejected }
}

export const AGREED_SYSTEM_PROMPT =
  promptText(`You check the verbatim English captions of a podcast episode, which come from a speech recognizer (whisper). At every spot listed below, two other, independent recognizers, YouTube's verbatim automatic captions and Apple Podcasts' captions, heard the same reading, different from the caption. Decide for each spot whether the caption should change to their reading.

When two independent recognizers agree and only whisper differs, whisper is usually wrong. So the default is to change to their reading, even when both readings make sense and mean the same. Keep the caption only when:

- their reading is a homophone or near-homophone that makes no sense in context. Example: "hole" said about golf, which both heard as "whole".
- only the way of writing differs: numbers, web addresses, the spelling of names. Examples: 24 seven and 24/7; GetDX.com slash Lenny and getdx.com/lenny.
- only a filler, an interjection or a repetition differs (you know, like, uh).

"neither has it" means neither caption has the words at this spot. Be stricter with these: Apple leaves words out on purpose, and YouTube drops small ones. Delete only when the words make the sentence senseless or wrong, such as "told" in "my impulse is told towards side chat". Keep what makes sense (the me in tell me, a, or).

Each line gives you EN (the caption as it is); TR (the {{language}} translation made from this English earlier, when there is one); previous and next (the lines around it, for context only); spot (a stretch of EN, and what the two heard there).

For each spot to change, one entry in findings:

- line: the line number.
- span: a stretch copied exactly from that line's EN that covers the spot and occurs only once in the line. For a deletion, take the neighboring words too.
- replacement: what the span becomes, in their reading, with the capitals and punctuation of the original.
- kind: "misheard".
- confidence: "high" when there is no reason to doubt their reading; "medium" when likely; "low" when unsure. A deletion is applied only at "high".
- zhFollows: true when TR was made from the caption's word and must be translated again after the change; false when TR agrees with the changed line or there is no TR.
- reason: one sentence in {{language}} on the evidence.

For each spot to keep, one entry in kept: line, span (the spot's words in EN) and reason (one sentence in {{language}} on why it stays).`)

const isDeletion = (spot: AgreedSpot) => !normalizedReading(spot.youtube) && !normalizedReading(spot.apple)

const formatSpot = (spot: AgreedSpot) =>
  isDeletion(spot)
    ? `   spot: "${spot.span}": neither has it`
    : `   spot: "${spot.span}": YouTube heard "${spot.youtube}", Apple heard "${spot.apple}"`

export function buildAgreedPrompt(targets: AgreedTarget[]) {
  const numbered = targets.map((target, i) => {
    const rows = [`${i + 1}. EN: ${target.en}`]
    if (target.zh) rows.push(`   TR: ${target.zh}`)
    if (target.prev) rows.push(`   previous: ${target.prev}`)
    if (target.next) rows.push(`   next: ${target.next}`)
    for (const spot of target.spots) rows.push(formatSpot(spot))
    return rows.join("\n")
  })
  return `<lines>\n${numbered.join("\n")}\n</lines>`
}

const overlapsSpot = (span: { start: number; end: number }, spot: { start: number; end: number }) =>
  span.start < spot.end && spot.start < span.end

export function parseAgreedReply(parsed, targets: AgreedTarget[]) {
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.findings))
    throw new Error('expected {"findings": [...], "kept": [...]}')
  const lines = targets.map(t => ({ en: t.en }))
  const findings: Finding[] = []
  const kept: KeptSpot[] = []
  const rejected: Rejected[] = []

  for (const entry of parsed.findings) {
    const { finding, problem } = validate(entry, lines)
    if (!finding) {
      rejected.push({ entry, problem })
      continue
    }
    const spots = targets[finding.target].spots.filter(spot => overlapsSpot(finding, spot))
    const unsure = finding.confidence === "low" || (spots.some(isDeletion) && finding.confidence !== "high")
    if (!spots.length) rejected.push({ entry, problem: "not at a listed position" })
    else if (unsure)
      kept.push({
        target: finding.target,
        start: finding.start,
        end: finding.end,
        reason: finding.reason,
        proposed: finding.replacement,
      })
    else findings.push(finding)
  }

  for (const entry of Array.isArray(parsed.kept) ? parsed.kept : []) {
    const line = entry?.line
    if (!Number.isInteger(line) || line < 1 || line > targets.length || typeof entry.span !== "string" || !entry.span)
      continue
    const { en, spots } = targets[line - 1]
    const starts: number[] = []
    for (let at = en.indexOf(entry.span); at !== -1; at = en.indexOf(entry.span, at + 1)) starts.push(at)
    const start = starts.find(at => spots.some(spot => overlapsSpot({ start: at, end: at + entry.span.length }, spot)))
    if (start === undefined) continue
    kept.push({
      target: line - 1,
      start,
      end: start + entry.span.length,
      reason: typeof entry.reason === "string" ? entry.reason.trim() : "",
      proposed: null,
    })
  }
  return { findings, kept, rejected }
}
