import { shiftSeconds } from "./ad-cuts.ts"
import { wordsByStretch } from "./apple-stretches.ts"
import { appleCheck } from "./retime-captions.ts"
import type { Sentence } from "./vtt-to-sentences.ts"
import { secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

export const TRANSCRIPT_FILE = "index.apple.ttml"

export const COMMAND_LINE_TOOLS = "/Library/Developer/CommandLineTools"

/**
 * The environments to compile the token helper in, in order. An Xcode older than macOS has a linker
 * that cannot read the newer SDK, while the Command Line Tools beside it can; so a failed compile is
 * tried once more with `DEVELOPER_DIR` pointing at them, when they are there and not already chosen.
 */
export const compileEnvironments = (env, commandLineTools) =>
  commandLineTools && env.DEVELOPER_DIR !== COMMAND_LINE_TOOLS
    ? [env, { ...env, DEVELOPER_DIR: COMMAND_LINE_TOOLS }]
    : [env]

export function parseEpisodeRef(input) {
  const value = String(input ?? "").trim()
  if (/^\d+$/.test(value)) return { trackId: value, storefront: "us" }
  if (!/^https?:\/\//i.test(value)) return null
  const url = new URL(value)
  if (!/(^|\.)podcasts\.apple\.com$/i.test(url.hostname)) throw new Error(`Not an Apple Podcasts link: ${value}`)
  const trackId = url.searchParams.get("i")
  if (!trackId || !/^\d+$/.test(trackId))
    throw new Error(`This link names a show, not an episode — it has no ?i=<trackId>: ${value}`)
  const first = url.pathname.split("/").filter(Boolean)[0] ?? ""
  return { trackId, storefront: /^[a-z]{2}$/i.test(first) ? first.toLowerCase() : "us" }
}

export const transcriptsURL = ({ trackId, storefront }) =>
  `https://amp-api.podcasts.apple.com/v1/catalog/${storefront}/podcast-episodes/${trackId}/transcripts` +
  "?fields=ttmlToken,ttmlAssetUrls&include%5Bpodcast-episodes%5D=podcast&l=en-US&with=entitlements"

export function ttmlAssetURL(response) {
  const errors = response?.errors ?? []
  if (errors.length)
    throw new Error(
      `Apple refused: ${errors.map(e => [e.status, e.code, e.title ?? e.detail].filter(Boolean).join(" ")).join("; ")}`,
    )
  const url = response?.data?.[0]?.attributes?.ttmlAssetUrls?.ttml
  if (!url) throw new Error("Apple has no transcript for this episode")
  return url
}

export function jwtExpiry(token) {
  const payload = String(token ?? "").split(".")[1]
  if (!payload) return null
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"))
    return Number.isFinite(exp) ? exp : null
  } catch {
    return null
  }
}

export function ttmlSeconds(value) {
  const parts = String(value).split(":")
  if (parts.length > 3 || parts.some(p => !/^\d+(\.\d+)?$/.test(p))) throw new Error(`Unreadable TTML time: ${value}`)
  return Math.round(parts.reduce((total, p) => total * 60 + Number(p), 0) * 1000) / 1000
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

const decode = text =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== "#") return ENTITIES[entity] ?? match
    const hex = entity[1] === "x" || entity[1] === "X"
    return String.fromCodePoint(parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10))
  })

const localName = (name: string) => name.slice(name.indexOf(":") + 1)

const TOKEN = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)([^>]*?)(\/?)>|([^<]+)/g
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function attributesOf(source) {
  const attributes: Record<string, string> = {}
  for (const [, name, double, single] of source.matchAll(ATTRIBUTE))
    attributes[localName(name)] = decode(double ?? single)
  return attributes
}

interface TtmlWord {
  start: number
  end: number
  text: string
}

interface TtmlSentence {
  start: number
  end: number
  speaker: string | null
  words: TtmlWord[]
  text: string
}

interface AppleTranscript {
  duration: number | null
  sentences: TtmlSentence[]
}

type Role = "paragraph" | "sentence" | "word"

export function parseTtml(xml: string): AppleTranscript {
  const stack: { name: string; role: Role | null }[] = []
  const sentences: TtmlSentence[] = []
  let duration: number | null = null
  let speaker: string | null = null
  let sentence: Omit<TtmlSentence, "text"> | null = null
  let word: TtmlWord | null = null

  const fail: (message: string) => never = message => {
    throw new Error(`Unexpected TTML: ${message}`)
  }

  const inSpeakerRoster = () =>
    stack
      .slice(-3)
      .map(e => e.name)
      .join(">") === "agents>agent>name"

  const addText = raw => {
    if (word) word.text += raw
    else if (raw.trim() && !inSpeakerRoster()) fail(`text outside a word: "${raw.trim().slice(0, 40)}"`)
  }

  for (const [, cdata, closing, rawName, rawAttributes, selfClosing, text] of xml.matchAll(TOKEN)) {
    if (cdata !== undefined) addText(cdata)
    else if (text !== undefined) addText(decode(text))
    else if (rawName === undefined) continue
    else if (closing) {
      const open = stack.pop()
      if (open?.name !== localName(rawName)) fail(`</${rawName}> closes <${open?.name ?? "nothing"}>`)
      if (open.role === "word") {
        const trimmed = word!.text.trim()
        if (!trimmed) fail(`empty word at ${word!.start}s`)
        sentence!.words.push({ start: word!.start, end: word!.end, text: trimmed })
        word = null
      } else if (open.role === "sentence") {
        if (!sentence!.words.length) fail(`sentence at ${sentence!.start}s has no words`)
        sentences.push({ ...sentence!, text: sentence!.words.map(w => w.text).join(" ") })
        sentence = null
      } else if (open.role === "paragraph") speaker = null
    } else {
      const name = localName(rawName)
      const attributes = attributesOf(rawAttributes)
      let role: Role | null = null
      if (name === "body" && attributes.dur && attributes.dur !== "None") duration = ttmlSeconds(attributes.dur)
      else if (name === "p") {
        role = "paragraph"
        speaker = attributes.agent ?? null
      } else if (name === "span" && attributes.unit === "sentence") {
        if (sentence) fail(`sentence nested in a sentence at ${attributes.begin}`)
        role = "sentence"
        sentence = { start: ttmlSeconds(attributes.begin), end: ttmlSeconds(attributes.end), speaker, words: [] }
      } else if (name === "span" && attributes.unit === "word") {
        if (!sentence) fail(`word outside a sentence at ${attributes.begin}`)
        if (word) fail(`word nested in a word at ${attributes.begin}`)
        role = "word"
        word = { start: ttmlSeconds(attributes.begin), end: ttmlSeconds(attributes.end), text: "" }
      }
      if (!selfClosing) stack.push({ name, role })
    }
  }

  if (stack.length) fail(`<${stack.at(-1)!.name}> is never closed`)
  if (!sentences.length) fail("no sentences")
  return { duration, sentences }
}

const clock = seconds => {
  const whole = Math.floor(seconds)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = whole % 60
  return [h, m, s].map(n => String(n).padStart(2, "0")).join(":")
}

export const transcriptText = ({ sentences }) =>
  sentences.map(s => `[${clock(s.start)}] ${s.speaker ?? "?"}: ${s.text}`).join("\n") + "\n"

export const servedWords = ({ sentences }, adCuts) =>
  sentences
    .flatMap(s => s.words)
    .map(w => ({ start: shiftSeconds(w.start, adCuts), end: shiftSeconds(w.end, adCuts), text: w.text }))
    .filter(w => w.start != null && w.end != null)

export const APPLE_DURATION_TOLERANCE = 2

export const SAME_DELIVERY_MIN_SHARE = 0.4
export const SAME_DELIVERY_MAX_MEDIAN_MS = 500

export const sameDelivery = ({ lines, located, medianMs }: { lines: number; located: number; medianMs: number }) =>
  (lines ? located / lines : 0) >= SAME_DELIVERY_MIN_SHARE && medianMs <= SAME_DELIVERY_MAX_MEDIAN_MS

const openedRows = (rows: readonly Sentence[], perRow: readonly (readonly number[] | null)[]) =>
  rows.map((r, i) => ({
    ...r,
    startTime: secondsToTimestamp(timestampToSeconds(r.startTime) + (perRow[i]?.[0] ?? 0) / 1000),
  }))

export function deliveryProblem(
  apple,
  meta,
  { rows, perRow = [] }: { rows?: Sentence[]; perRow?: (number[] | null)[] } = {},
) {
  if (apple.duration != null) {
    const delivered = meta.sourceDurationSeconds ?? meta.durationSeconds
    if (Math.abs(apple.duration - delivered) <= APPLE_DURATION_TOLERANCE) return null
    return `Apple transcribed ${apple.duration}s of audio and ours is ${delivered}s, not the same delivery`
  }
  if (!Array.isArray(rows)) throw new Error("deliveryProblem needs the caption rows when Apple's TTML has no duration")
  const check = appleCheck(openedRows(rows, perRow), servedWords(apple, meta.adCuts ?? []))
  if (sameDelivery(check)) return null
  const { lines, located, medianMs } = check
  const share = lines ? located / lines : 0
  return `Apple's TTML states no audio length; only ${Math.round(share * 100)}% of the lines match the captions, median ${(medianMs / 1000).toFixed(2)}s apart, not the same delivery`
}

export function appleOnOurClock(
  apple: AppleTranscript,
  meta,
  { rows, perRow = [] }: { rows: Sentence[]; perRow?: (number[] | null)[] },
): { problem: string | null; words: TtmlWord[] } {
  const problem = deliveryProblem(apple, meta, { rows, perRow })
  const served = servedWords(apple, meta.adCuts ?? []) as TtmlWord[]
  if (!problem) return { problem, words: served }
  const heard = apple.sentences.flatMap(s => s.words)
  const { words, offAt } = wordsByStretch(rows, perRow, heard, { duration: meta.durationSeconds, adCuts: meta.adCuts })
  if (!sameDelivery(appleCheck(openedRows(rows, perRow), words))) return { problem, words: served }
  if (offAt !== null)
    return {
      problem: `${problem}; aligned stretch by stretch, the lines from ${offAt + 1} on still do not match`,
      words: served,
    }
  return { problem: null, words }
}
