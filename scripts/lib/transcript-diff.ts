import { editDistance } from "../../shared/edit-distance.ts"

export const DEFAULTS = {
  anchorRun: 3,
  windows: [24, 240, 2400],
  maxHunkTokens: 6,
  minLineCoverage: 0.6,
  confirmTokens: 20,
  confirmShare: 0.6,
}

export const FILLERS = new Set([
  "um",
  "umm",
  "uh",
  "uhh",
  "uhm",
  "er",
  "erm",
  "ah",
  "eh",
  "hmm",
  "hm",
  "mm",
  "mhm",
  "mmhmm",
])

export const STYLE_OMISSIONS = [
  ["you", "know"],
  ["kind", "of"],
  ["sort", "of"],
  ["i", "mean"],
  ["like"],
  ["so"],
  ["and"],
  ["but"],
  ["yeah"],
  ["okay"],
  ["ok"],
  ["oh"],
  ["just"],
  ["well"],
  ["right"],
]

export interface CaptionToken {
  line: number
  start: number
  end: number
  norm: string
}

export interface SourceToken {
  raw: string
  norm: string
  time: number
}

interface Gap {
  firstLine: number
  lastLine: number
  oursWords: number
  sourceWords: number
  heard: string
  time: number | null
}

export interface Insertion {
  after: number | null
  before: number | null
  heard: string
  time: number
}

interface Substitution {
  line: number
  start: number
  end: number
  span: string
  heard: string
  time: number | null
}

export const normalise = word => word.toLowerCase().replace(/[^a-z0-9]/g, "")

export const spelledAlike = (a: string, b: string, minLetters = 4) =>
  a === b || (Math.min(a.length, b.length) >= minLetters && a[0] === b[0] && editDistance(a, b) <= 1)

const keep = norm => norm && !FILLERS.has(norm)

export function withoutStyle(norms) {
  const rest: string[] = []
  for (let i = 0; i < norms.length;) {
    const phrase = STYLE_OMISSIONS.find(p => p.every((word, k) => norms[i + k] === word))
    if (phrase) i += phrase.length
    else rest.push(norms[i++])
  }
  return rest
}

function isRepeatOrStyle(dropped, before, after) {
  const rest = withoutStyle(dropped)
  const n = rest.length
  if (!n) return true
  const lead = before.slice(-n)
  const seq = [...lead, ...rest, ...after.slice(0, n)]
  for (let s = 0; s <= lead.length; s++) {
    if (s + 2 * n > seq.length) break
    if (seq.slice(s, s + n).every((norm, k) => norm === seq[s + n + k])) return true
  }
  return false
}

function equivalentPlacements(dropped, before, after) {
  const placements = [{ dropped, before, after }]
  for (let d = dropped, b = before, a = after; b.length && b.at(-1) === d.at(-1);) {
    ;[d, b, a] = [[b.at(-1), ...d.slice(0, -1)], b.slice(0, -1), [d.at(-1), ...a]]
    placements.push({ dropped: d, before: b, after: a })
  }
  for (let d = dropped, b = before, a = after; a.length && a[0] === d[0];) {
    ;[d, b, a] = [[...d.slice(1), a[0]], [...b, d[0]], a.slice(1)]
    placements.push({ dropped: d, before: b, after: a })
  }
  return placements
}

export const isStyleOmission = (dropped, before: string[] = [], after: string[] = []) =>
  equivalentPlacements(dropped, before, after).some(p => isRepeatOrStyle(p.dropped, p.before, p.after))

const dropRepeats = <T extends { norm: string }>(tokens: T[]) =>
  tokens.filter((token, i) => i === 0 || token.norm !== tokens[i - 1].norm)

export const normalizedReading = text => text.split(/\s+/).map(normalise).filter(keep).join("")

export function captionTokens(lines) {
  const tokens: CaptionToken[] = []
  lines.forEach((text, line) => {
    for (const match of text.matchAll(/\S+/g)) {
      const norm = normalise(match[0])
      if (keep(norm)) tokens.push({ line, start: match.index, end: match.index + match[0].length, norm })
    }
  })
  return dropRepeats(tokens)
}

export function sourceTokens(sourceLines) {
  const tokens: SourceToken[] = []
  for (const { start, text } of sourceLines) {
    for (const raw of text.split(/\s+/)) {
      const norm = normalise(raw)
      if (keep(norm)) tokens.push({ raw, norm, time: start })
    }
  }
  return dropRepeats(tokens)
}

function anchorAt(ours, i, theirs, j, run) {
  for (let k = 0; k < run; k++) if (ours[i + k].norm !== theirs[j + k].norm) return false
  return true
}

function continuesFrom(ours, a, theirs, b, { confirmTokens, confirmShare }) {
  const n = Math.min(confirmTokens, ours.length - a)
  const pool = new Map()
  for (const { norm } of theirs.slice(b, b + n + Math.ceil(n / 2))) pool.set(norm, (pool.get(norm) ?? 0) + 1)
  let hits = 0
  for (const { norm } of ours.slice(a, a + n)) {
    if (!pool.get(norm)) continue
    pool.set(norm, pool.get(norm) - 1)
    hits++
  }
  return hits >= confirmShare * n
}

function findAnchor(ours, i, theirs, j, { radius, shorterSide, confirm }, options) {
  for (let d = 1; d <= 2 * radius; d++) {
    for (let di = Math.max(0, d - radius); di <= Math.min(d, radius); di++) {
      if (Math.min(di, d - di) > shorterSide) continue
      const a = i + di
      const b = j + d - di
      if (a >= ours.length || b >= theirs.length) continue
      const run = Math.min(options.anchorRun, ours.length - a, theirs.length - b)
      if (!anchorAt(ours, a, theirs, b, run)) continue
      if (confirm && !continuesFrom(ours, a, theirs, b, options)) continue
      return { i: a, j: b }
    }
  }
  return null
}

export function alignTokens<O extends { norm: string }, T extends { norm: string }>(
  ours: O[],
  theirs: T[],
  options: Partial<typeof DEFAULTS> = {},
) {
  const settings = { ...DEFAULTS, ...options }
  const [near, ...far] = settings.windows
  const passes = [
    { radius: near, shorterSide: Infinity, confirm: false },
    ...far.map(radius => ({ radius, shorterSide: settings.maxHunkTokens, confirm: true })),
    ...far.map(radius => ({ radius, shorterSide: Infinity, confirm: true })),
  ]
  const matched = new Array(ours.length).fill(false)
  const hunks: { at: number; ours: O[]; theirs: T[] }[] = []
  let i = 0
  let j = 0
  while (i < ours.length && j < theirs.length) {
    if (ours[i].norm === theirs[j].norm) {
      matched[i] = true
      i++
      j++
      continue
    }
    let anchor: { i: number; j: number } | null = null
    for (const pass of passes) {
      anchor = findAnchor(ours, i, theirs, j, pass, settings)
      if (anchor) break
    }
    if (!anchor) break
    hunks.push({ at: i, ours: ours.slice(i, anchor.i), theirs: theirs.slice(j, anchor.j) })
    i = anchor.i
    j = anchor.j
  }
  return { matched, hunks, unaligned: ours.length - i }
}

export function diffAgainstSource(lines, sourceLines, options = {}) {
  const { maxHunkTokens, minLineCoverage } = { ...DEFAULTS, ...options }
  const ours = captionTokens(lines)
  const theirs = sourceTokens(sourceLines)
  const { matched, hunks, unaligned } = alignTokens(ours, theirs, options)

  const perLine = lines.map(() => ({ tokens: 0, matched: 0 }))
  ours.forEach((token, k) => {
    perLine[token.line].tokens++
    if (matched[k]) perLine[token.line].matched++
  })
  const covered = perLine.map(c => c.tokens > 0 && c.matched / c.tokens >= minLineCoverage)

  const norms = tokens => tokens.map(t => t.norm)
  const substitutions: Substitution[] = []
  const insertions: Insertion[] = []
  const mismatches: Gap[] = []
  const gaps: Gap[] = []
  let skipped = 0
  let omitted = 0
  for (const hunk of hunks) {
    const firstLine = hunk.ours[0]?.line ?? ours[hunk.at - 1]?.line ?? ours[hunk.at]?.line ?? 0
    gaps.push({
      firstLine,
      lastLine: hunk.ours.at(-1)?.line ?? ours[hunk.at]?.line ?? firstLine,
      oursWords: withoutStyle(norms(hunk.ours)).length,
      sourceWords: withoutStyle(norms(hunk.theirs)).length,
      heard: hunk.theirs.map(t => t.raw).join(" "),
      time: hunk.theirs[0]?.time ?? null,
    })
    if (!hunk.ours.length) {
      if (!withoutStyle(norms(hunk.theirs)).length) continue
      insertions.push({
        after: ours[hunk.at - 1]?.line ?? null,
        before: ours[hunk.at]?.line ?? null,
        heard: hunk.theirs.map(t => t.raw).join(" "),
        time: hunk.theirs[0].time,
      })
      continue
    }
    const next = hunk.at + hunk.ours.length
    if (
      !hunk.theirs.length &&
      isStyleOmission(
        norms(hunk.ours),
        norms(ours.slice(Math.max(0, hunk.at - 6), hunk.at)),
        norms(ours.slice(next, next + 6)),
      )
    ) {
      omitted++
      continue
    }
    if (hunk.theirs.length > maxHunkTokens) {
      mismatches.push({
        firstLine: hunk.ours[0].line,
        lastLine: hunk.ours.at(-1)!.line,
        oursWords: hunk.ours.length,
        sourceWords: withoutStyle(norms(hunk.theirs)).length,
        heard: hunk.theirs.map(t => t.raw).join(" "),
        time: hunk.theirs[0].time,
      })
    }
    const line = hunk.ours[0].line
    const ignorable =
      hunk.ours.map(t => t.norm).join("") === hunk.theirs.map(t => t.norm).join("") ||
      hunk.ours.length > maxHunkTokens ||
      hunk.theirs.length > maxHunkTokens ||
      hunk.ours.some(t => t.line !== line)
    if (ignorable) {
      skipped++
      continue
    }
    const start = hunk.ours[0].start
    const end = hunk.ours.at(-1)!.end
    substitutions.push({
      line,
      start,
      end,
      span: lines[line].slice(start, end),
      heard: hunk.theirs.map(t => t.raw).join(" "),
      time: hunk.theirs[0]?.time ?? null,
    })
  }

  const lastMatched = matched.lastIndexOf(true)

  return {
    substitutions,
    insertions,
    mismatches,
    gaps,
    lastHeardLine: lastMatched === -1 ? -1 : ours[lastMatched].line,
    covered,
    stats: {
      ourTokens: ours.length,
      theirTokens: theirs.length,
      matchedTokens: matched.filter(Boolean).length,
      hunks: hunks.length,
      substitutions: substitutions.length,
      insertions: insertions.length,
      omitted,
      skipped,
      unaligned,
      coveredLines: covered.filter(Boolean).length,
    },
  }
}
