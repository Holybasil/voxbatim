export type NoteLanguage = "en" | "zh" | "both"

export const IMAGE_WIDTH = 1080
export const PADDING = 80
export const MAX_CANVAS_PIXELS = 16_777_216
export const ICON_SIZE = 36
export const COVER_SIZE = 72

export interface TextStyle {
  size: number
  lineHeight: number
  weight: 400 | 500
  color: "fg" | "soft" | "muted" | "faint" | "caption"
  learner?: true
}

export const STYLES = {
  note: { size: 34, lineHeight: 52, weight: 400, color: "fg" },
  english: { size: 30, lineHeight: 38, weight: 400, color: "caption" },
  chinese: { size: 24, lineHeight: 36, weight: 400, color: "caption", learner: true },
  chineseOnly: { size: 26, lineHeight: 38, weight: 400, color: "caption", learner: true },
  name: { size: 24, lineHeight: 34, weight: 400, color: "soft" },
  show: { size: 21, lineHeight: 30, weight: 400, color: "muted" },
  brand: { size: 30, lineHeight: 38, weight: 500, color: "fg" },
} satisfies Record<string, TextStyle>

export type Measure = (text: string, style: TextStyle) => number

export interface TextOp {
  kind: "text"
  text: string
  x: number
  y: number
  style: TextStyle
  baseline?: boolean
}

export type DrawOp =
  | TextOp
  | { kind: "divider"; x: number; y: number; width: number; height: number }
  | { kind: "icon"; x: number; y: number; size: number }
  | { kind: "cover"; x: number; y: number; size: number }
  | { kind: "qr"; x: number; y: number; size: number }

export interface NoteImageInput {
  lines: { text: string; zh: string | null }[]
  body: string
  name: string
  show: string
  language: NoteLanguage
}

const NO_LINE_START = new Set([..."，。、；：！？）」』】》〉,.;:!?)]}’”…%"])

const NO_LINE_END = new Set([..."（「『【《〈([{‘“"])

const trailingOpeners = (line: string) => {
  let end = line.length
  while (end > 0 && NO_LINE_END.has(line[end - 1] ?? "")) end--
  return line.slice(end)
}

const TOKEN = /[A-Za-z0-9À-ɏ'’\-_.,:;!?%&@#/+]+|\s+|[\s\S]/gu

export const tokens = (text: string) => text.match(TOKEN) ?? []

const isSpace = (token: string) => /^\s+$/.test(token)

const splitLong = (token: string, maxWidth: number, style: TextStyle, measure: Measure) => {
  const pieces: string[] = []
  let piece = ""
  for (const char of token) {
    if (piece && measure(piece + char, style) > maxWidth) {
      pieces.push(piece)
      piece = char
    } else piece += char
  }
  if (piece) pieces.push(piece)
  return pieces
}

export const wrap = (text: string, maxWidth: number, style: TextStyle, measure: Measure): string[] => {
  const lines: string[] = []
  for (const paragraph of text.split("\n")) {
    let line = ""
    for (const token of tokens(paragraph)) {
      if (!line && isSpace(token)) continue
      const next = line + token
      if (!line || measure(next.trimEnd(), style) <= maxWidth || NO_LINE_START.has(token)) {
        if (!line && measure(token, style) > maxWidth) {
          const pieces = splitLong(token, maxWidth, style, measure)
          lines.push(...pieces.slice(0, -1))
          line = pieces[pieces.length - 1] ?? ""
        } else line = next
        continue
      }
      const carry = trailingOpeners(line)
      const kept = line.slice(0, line.length - carry.length).trimEnd()
      if (!kept) {
        line = next
        continue
      }
      lines.push(kept)
      if (isSpace(token)) line = carry
      else if (measure(carry + token, style) > maxWidth) {
        const pieces = splitLong(carry + token, maxWidth, style, measure)
        lines.push(...pieces.slice(0, -1))
        line = pieces[pieces.length - 1] ?? ""
      } else line = carry + token
    }
    lines.push(line.trimEnd())
  }
  return lines
}

const clamp = (lines: string[], count: number) =>
  lines.length <= count ? lines : [...lines.slice(0, count - 1), `${lines[count - 1]}…`]

const NOTE_GAP = 56
const LINE_GAP = 20
const TRANSLATION_GAP = 8
const SOURCE_GAP = 32
const SOURCE_TEXT_GAP = 24
const SOURCE_NAME_GAP = 4
const DIVIDER_GAP = 48
const DIVIDER_HEIGHT = 2

export const layoutNoteImage = (input: NoteImageInput, qrSize: number, measure: Measure) => {
  const ops: DrawOp[] = []
  let y = PADDING

  const note = input.body.trim()
  if (note) {
    for (const line of wrap(note, IMAGE_WIDTH - PADDING * 2, STYLES.note, measure)) {
      ops.push({ kind: "text", text: line, x: PADDING, y, style: STYLES.note })
      y += STYLES.note.lineHeight
    }
    y += NOTE_GAP
  }

  ops.push({ kind: "icon", x: PADDING, y, size: ICON_SIZE })
  y += ICON_SIZE + LINE_GAP

  const quoteX = PADDING
  const quoteWidth = IMAGE_WIDTH - PADDING - quoteX
  const block = (text: string, style: TextStyle) => {
    for (const line of wrap(text, quoteWidth, style, measure)) {
      ops.push({ kind: "text", text: line, x: quoteX, y, style })
      y += style.lineHeight
    }
  }

  input.lines.forEach((line, index) => {
    if (index > 0) y += LINE_GAP
    const english = input.language !== "zh" || !line.zh
    const chinese = input.language !== "en" && line.zh
    if (english) block(line.text, STYLES.english)
    if (english && chinese) {
      y += TRANSLATION_GAP
      block(chinese, STYLES.chinese)
    }
    if (!english && chinese) block(chinese, STYLES.chineseOnly)
  })

  y += SOURCE_GAP
  const sourceX = quoteX + COVER_SIZE + SOURCE_TEXT_GAP
  const sourceWidth = IMAGE_WIDTH - PADDING - sourceX
  const nameLines = clamp(wrap(input.name, sourceWidth, STYLES.name, measure), 2)
  const showLines = input.show ? clamp(wrap(input.show, sourceWidth, STYLES.show, measure), 1) : []
  const sourceTextHeight =
    nameLines.length * STYLES.name.lineHeight + (showLines.length ? SOURCE_NAME_GAP + STYLES.show.lineHeight : 0)
  const sourceHeight = Math.max(COVER_SIZE, sourceTextHeight)
  ops.push({ kind: "cover", x: quoteX, y: y + (sourceHeight - COVER_SIZE) / 2, size: COVER_SIZE })
  let textY = y + (sourceHeight - sourceTextHeight) / 2
  for (const line of nameLines) {
    ops.push({ kind: "text", text: line, x: sourceX, y: textY, style: STYLES.name })
    textY += STYLES.name.lineHeight
  }
  textY += SOURCE_NAME_GAP
  for (const line of showLines) ops.push({ kind: "text", text: line, x: sourceX, y: textY, style: STYLES.show })

  y += sourceHeight

  const dividerTop = y + DIVIDER_GAP
  ops.push({
    kind: "divider",
    x: PADDING,
    y: dividerTop,
    width: IMAGE_WIDTH - PADDING * 2,
    height: DIVIDER_HEIGHT,
  })

  const footerTop = dividerTop + DIVIDER_HEIGHT + DIVIDER_GAP
  ops.push({ kind: "qr", x: IMAGE_WIDTH - PADDING - qrSize, y: footerTop, size: qrSize })
  ops.push({ kind: "text", text: "Voxbatim", x: PADDING, y: footerTop + qrSize, style: STYLES.brand, baseline: true })

  const height = Math.ceil(footerTop + qrSize + PADDING)
  return { width: IMAGE_WIDTH, height, ops }
}

export const fitsCanvas = ({ width, height }: { width: number; height: number }) => width * height <= MAX_CANVAS_PIXELS
