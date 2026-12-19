import { FILLERS, normalise, normalizedReading } from "./transcript-diff.ts"

type Span = { start: number; end: number }
type Heard = Span & { heard: string }
type VerdictFinding = Span & {
  span: string
  replacement: string
  kind: string
  confidence: string
  zhFollows?: boolean
}
type VerdictSource = { name: string; substitutions: Heard[]; covered?: boolean }
export type Support = "agree" | "conflict" | "silent" | "none"
export type Verdict = "auto" | "ask" | "drop"

const CONFIDENCE_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 }

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end

const tokensOf = (text: string) =>
  text
    .split(/\s+/)
    .map(normalise)
    .filter(t => t && !FILLERS.has(t))

const subtract = (from: string[], take: string[]) => {
  const rest = [...take]
  return from.filter(token => {
    const at = rest.indexOf(token)
    if (at === -1) return true
    rest.splice(at, 1)
    return false
  })
}

function runMatching(tokens: string[], joined: string) {
  for (let i = 0; i < tokens.length; i++) {
    let built = ""
    for (let j = i; j < tokens.length && built.length < joined.length; j++) {
      built += tokens[j]
      if (built === joined) return { start: i, end: j + 1 }
    }
  }
  return null
}

export const isCosmetic = ({ span, replacement }: { span: string; replacement: string }) =>
  normalizedReading(span) === normalizedReading(replacement)

export function replaceSpans(text: string, spans: (Span & { text: string })[]) {
  let out = text
  for (const { start, end, text: replacement } of [...spans].sort((a, b) => b.start - a.start))
    out = out.slice(0, start) + replacement + out.slice(end)
  return out
}

function readsTheSame(text: string, finding: VerdictFinding, heardBy: Heard[]) {
  const from = Math.min(finding.start, ...heardBy.map(s => s.start))
  const to = Math.max(finding.end, ...heardBy.map(s => s.end))
  const proposed = text.slice(from, finding.start) + finding.replacement + text.slice(finding.end, to)
  const theirs = replaceSpans(
    text.slice(from, to),
    heardBy.map(s => ({ start: s.start - from, end: s.end - from, text: s.heard })),
  )
  return tokensOf(proposed).join("") === tokensOf(theirs).join("")
}

function heardTheChange(finding: VerdictFinding, heardBy: Heard[]) {
  const spanTokens = tokensOf(finding.span)
  const replacementTokens = tokensOf(finding.replacement)
  const added = subtract(replacementTokens, spanTokens)
  const removed = subtract(spanTokens, replacementTokens)
  const heard = tokensOf(heardBy.map(s => s.heard).join(" "))

  let rest = heard
  if (added.length) {
    const run = runMatching(heard, added.join(""))
    if (!run) return false
    rest = [...heard.slice(0, run.start), ...heard.slice(run.end)]
  }
  return !removed.some(token => rest.includes(token))
}

export function supportFor(
  text: string,
  finding: VerdictFinding,
  substitutions: Heard[],
  covered: boolean | undefined,
): Support {
  const heardBy = substitutions.filter(s => overlaps(s, finding))
  if (!heardBy.length || isCosmetic(finding)) return covered ? "silent" : "none"
  return readsTheSame(text, finding, heardBy) || heardTheChange(finding, heardBy) ? "agree" : "conflict"
}

export function verdictFor(
  { kind, confidence, cosmetic }: { kind: string; confidence: string; cosmetic: boolean },
  supports: string[],
): Verdict {
  if (confidence === "low") return "drop"
  if (cosmetic) return "ask"
  const agreed = supports.includes("agree")
  const conflicted = supports.includes("conflict")
  if (kind === "spelling") return agreed && !conflicted && confidence === "high" ? "auto" : "ask"
  if (conflicted) return "ask"
  if (agreed) return "auto"
  return confidence === "high" ? "ask" : "drop"
}

function withoutOverlaps<F extends VerdictFinding>(findings: F[]) {
  const kept: F[] = []
  const ranked = [...findings].sort((a, b) => CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence])
  for (const finding of ranked) if (!kept.some(k => overlaps(k, finding))) kept.push(finding)
  return kept.sort((a, b) => a.start - b.start)
}

function core(span: string, replacement: string) {
  const a = span.toLowerCase().split(/\s+/)
  const b = replacement.toLowerCase().split(/\s+/)
  let head = 0
  while (head < a.length - 1 && head < b.length - 1 && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head - 1 && tail < b.length - head - 1 && a.at(-1 - tail) === b.at(-1 - tail)) tail++
  return `${a.slice(head, a.length - tail).join(" ")}→${b.slice(head, b.length - tail).join(" ")}`
}

export function questionGroup(items: { verdict: string; cosmetic: boolean; span: string; replacement: string }[]) {
  const kept = items.filter(item => item.verdict !== "drop")
  if (kept.length && kept.every(item => item.cosmetic)) return "cosmetic"
  return kept
    .filter(item => !item.cosmetic)
    .map(item => core(item.span, item.replacement))
    .join(" + ")
}

export function decideLine<F extends VerdictFinding>({
  text,
  findings,
  sources = [],
}: {
  text: string
  findings: F[]
  sources?: VerdictSource[]
}) {
  const items = withoutOverlaps(findings).map(finding => {
    const cosmetic = isCosmetic(finding)
    const bySource: Record<string, { support: Support; heard: string[] }> = Object.fromEntries(
      sources.map(({ name, substitutions, covered }) => [
        name,
        {
          support: supportFor(text, finding, substitutions, covered),
          heard: substitutions.filter(s => overlaps(s, finding)).map(s => s.heard),
        },
      ]),
    )
    const supports = Object.values(bySource).map(s => s.support)
    return { ...finding, cosmetic, sources: bySource, verdict: verdictFor({ ...finding, cosmetic }, supports) }
  })
  const kept = items.filter(item => item.verdict !== "drop")
  const verdict = kept.some(item => item.verdict === "ask") ? "ask" : kept.length ? "auto" : "drop"
  if (verdict === "drop") return { verdict, items, to: null, alternatives: [], group: null, zhFollows: false }

  const to = replaceSpans(
    text,
    kept.map(item => ({ start: item.start, end: item.end, text: item.replacement })),
  )
  const alternatives: { source: string; to: string }[] = [{ source: "claude", to }]
  for (const { name, substitutions } of sources) {
    const disputed = substitutions.filter(
      s => s.heard && kept.some(item => item.sources[name].support === "conflict" && overlaps(s, item)),
    )
    if (!disputed.length) continue
    const reading = replaceSpans(
      text,
      disputed.map(s => ({ start: s.start, end: s.end, text: s.heard })),
    )
    if (reading !== text && alternatives.every(a => a.to !== reading)) alternatives.push({ source: name, to: reading })
  }
  return {
    verdict,
    items,
    to,
    alternatives,
    group: verdict === "ask" ? questionGroup(items) : null,
    zhFollows: kept.some(item => item.zhFollows === true),
  }
}

export const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`

export const retextCommand = (
  slug: string,
  from: string,
  to: string,
  { apply = false, dropTranslation = false } = {},
) =>
  [
    "node --env-file=.env.local scripts/retext.ts",
    slug,
    "--from",
    shellQuote(from),
    "--to",
    shellQuote(to),
    ...(dropTranslation ? ["--drop-translation"] : []),
    ...(apply ? ["--apply"] : []),
  ].join(" ")
