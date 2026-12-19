import { normalizeWords, trigramsOf } from "./ad-cuts.ts"

const CUE_TIMING = /^(\d{2}):(\d{2}):(\d{2}\.\d{3}) --> (\d{2}):(\d{2}):(\d{2}\.\d{3})/
const ROLLING = /<\d{2}:\d{2}:\d{2}\.\d{3}><c>/
const ENTITIES = { "&gt;": ">", "&lt;": "<", "&amp;": "&", "&quot;": '"', "&#39;": "'", "&nbsp;": " " }

export const DEFAULTS = {
  durationToleranceSeconds: 5,
  durationToleranceRatio: 0.002,
  maxDurationRatio: 0.1,
  minTitleScore: 0.5,
  minContainment: 0.7,
}

const toSeconds = (h, m, s) => Number(h) * 3600 + Number(m) * 60 + Number(s)

export const cleanCaptionText = text =>
  text
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:gt|lt|amp|quot|#39|nbsp);/g, entity => ENTITIES[entity])
    .replace(/>>/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()

function cues(text) {
  const out: { start: number; body: string[] }[] = []
  for (const row of text.replace(/\r/g, "").split("\n")) {
    const timing = row.match(CUE_TIMING)
    if (timing) out.push({ start: toSeconds(timing[1], timing[2], timing[3]), body: [] })
    else if (out.length) out.at(-1)!.body.push(row)
  }
  for (const cue of out) while (cue.body.length && cue.body.at(-1) === "") cue.body.pop()
  return out
}

export function parseYoutubeVtt(text) {
  const rolling = ROLLING.test(text)
  const lines: { start: number; text: string }[] = []
  for (const { start, body } of cues(text)) {
    const latest = rolling ? body.at(-1) : body.filter(row => row.trim()).join(" ")
    if (!latest?.trim()) continue
    const cleaned = cleanCaptionText(latest)
    if (!cleaned) continue
    if (rolling && lines.at(-1)?.text === cleaned) continue
    lines.push({ start, text: cleaned })
  }
  return lines
}

export const publisherShort = publisher => (publisher ?? "").split(/[:|]/)[0].trim()

const titleWords = text => new Set(normalizeWords(text).filter(word => word.length > 2))

export function titleScore(a, b) {
  const left = titleWords(a)
  const right = titleWords(b)
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const word of left) if (right.has(word)) shared++
  return shared / Math.min(left.size, right.size)
}

export const channelMatches = (channel, publisher) => {
  const want = normalizeWords(publisherShort(publisher)).join(" ")
  const have = normalizeWords(channel ?? "").join(" ")
  return Boolean(want) && Boolean(have) && (have.includes(want) || want.includes(have))
}

interface VideoCandidate {
  id: string
  duration: number
  title?: string
  channel?: string
}

interface VideoRanking {
  durationDelta: number
  durationMatch: boolean
  titleScore: number
  channelMatch: boolean
}

export function rankVideos<C extends VideoCandidate>(candidates: C[], { name, publisher, durations }, options = {}) {
  const { durationToleranceSeconds, durationToleranceRatio, maxDurationRatio, minTitleScore } = {
    ...DEFAULTS,
    ...options,
  }
  const seen = new Set()
  const ranked: (C & VideoRanking)[] = []
  for (const candidate of candidates) {
    if (!candidate?.id || seen.has(candidate.id) || !Number.isFinite(candidate.duration)) continue
    seen.add(candidate.id)
    const deltas = durations.map(d => ({ d, delta: Math.abs(candidate.duration - d) }))
    const best = deltas.sort((a, b) => a.delta - b.delta)[0]
    if (!best || best.delta > best.d * maxDurationRatio) continue
    const durationMatch = best.delta <= Math.max(durationToleranceSeconds, best.d * durationToleranceRatio)
    const score = titleScore(candidate.title ?? "", name)
    if (!durationMatch && score < minTitleScore) continue
    ranked.push({
      ...candidate,
      durationDelta: best.delta,
      durationMatch,
      titleScore: score,
      channelMatch: channelMatches(candidate.channel, publisher),
    })
  }
  return ranked.sort(
    (a, b) =>
      Number(b.durationMatch) - Number(a.durationMatch) ||
      Number(b.channelMatch) - Number(a.channelMatch) ||
      a.durationDelta - b.durationDelta ||
      b.titleScore - a.titleScore,
  )
}

export function videoContainment(ourText, theirText) {
  const ours = trigramsOf(normalizeWords(ourText))
  if (!ours.length) return 0
  const theirs = new Set(trigramsOf(normalizeWords(theirText)))
  let hits = 0
  for (const gram of ours) if (theirs.has(gram)) hits++
  return hits / ours.length
}
