import { describe, expect, it } from "vitest"

import {
  IMAGE_WIDTH,
  MAX_CANVAS_PIXELS,
  type Measure,
  type NoteImageInput,
  STYLES,
  type TextOp,
  fitsCanvas,
  layoutNoteImage,
  tokens,
  wrap,
} from "./note-image-layout"

const measure: Measure = (text, style) => [...text].length * style.size * 0.5

const style = { ...STYLES.english, size: 10 }

describe("tokens", () => {
  it("keeps English words and their punctuation whole, and splits Chinese into characters", () => {
    expect(tokens("Hi, it's rabbit。好的")).toEqual(["Hi,", " ", "it's", " ", "rabbit", "。", "好", "的"])
  })
})

describe("wrap", () => {
  it("breaks English between words", () => {
    expect(wrap("one two three four", 50, style, measure)).toEqual(["one two", "three four"])
  })

  it("breaks Chinese between any two characters", () => {
    expect(wrap("模型不是一个词一个词", 25, style, measure)).toEqual(["模型不是一", "个词一个词"])
  })

  it("never starts a line with closing punctuation", () => {
    expect(wrap("一二三四五，六", 25, style, measure)).toEqual(["一二三四五，", "六"])
  })

  it("never ends a line with opening punctuation", () => {
    expect(wrap("ab (cd", 20, style, measure)).toEqual(["ab", "(cd"])
    expect(wrap("一二三（四", 20, style, measure)).toEqual(["一二三", "（四"])
  })

  it("keeps an English word inside Chinese whole", () => {
    expect(wrap("押韵用 rabbit 来押", 30, style, measure)).toEqual(["押韵用", "rabbit", "来押"])
  })

  it("splits a word longer than the line", () => {
    expect(wrap("abcdefghij", 25, style, measure)).toEqual(["abcde", "fghij"])
  })

  it("keeps the writer's own line breaks", () => {
    expect(wrap("one\ntwo", 500, style, measure)).toEqual(["one", "two"])
  })
})

const input = {
  lines: [
    { text: "First line of the note.", zh: "第一句。" },
    { text: "Second line.", zh: null },
  ],
  body: "Why it matters.",
  name: "Episode name",
  show: "Show name",
  language: "both" as const,
}

const texts = (ops: ReturnType<typeof layoutNoteImage>["ops"]) =>
  ops.filter((op): op is TextOp => op.kind === "text").map(op => op.text)

const QR = 214

const layout = (value: NoteImageInput) => layoutNoteImage(value, QR, measure)

const textOp = (ops: ReturnType<typeof layoutNoteImage>["ops"], text: string) =>
  ops.find((op): op is TextOp => op.kind === "text" && op.text === text)!

describe("layoutNoteImage", () => {
  it("is 1080 wide and only as tall as its content", () => {
    const short = layout(input)
    expect(short.width).toBe(IMAGE_WIDTH)
    expect(short.height).toBeLessThan(1350)
    const qr = short.ops.find(op => op.kind === "qr")!
    expect(short.height).toBeGreaterThan(qr.y + qr.size)
  })

  it("grows taller with more lines", () => {
    const long = {
      ...input,
      lines: Array(8).fill({ text: "A fairly long line ".repeat(6), zh: "很长的一句".repeat(8) }),
    }
    expect(layout(long).height).toBeGreaterThan(layout(input).height)
  })

  it("says when a note is too long to draw on one canvas", () => {
    const line = { text: "A fairly long line ".repeat(6), zh: "很长的一句".repeat(8) }
    expect(fitsCanvas(layout({ ...input, lines: Array(8).fill(line) }))).toBe(true)
    const huge = layout({ ...input, lines: Array(120).fill(line) })
    expect(huge.height).toBeGreaterThan(MAX_CANVAS_PIXELS / IMAGE_WIDTH)
    expect(fitsCanvas(huge)).toBe(false)
  })

  it("marks only the translated lines as the learner's language, which takes its own quotes", () => {
    for (const language of ["both", "zh"] as const) {
      const { ops } = layout({ ...input, language })
      expect(textOp(ops, "第一句。").style.learner).toBe(true)
      for (const text of ["Second line.", "Why it matters.", "Episode name", "Show name", "Voxbatim"])
        expect(textOp(ops, text).style.learner).toBeUndefined()
    }
  })

  it("shows English, Chinese or both", () => {
    expect(texts(layout({ ...input, language: "both" }).ops)).toEqual(
      expect.arrayContaining(["First line of the note.", "第一句。"]),
    )
    expect(texts(layout({ ...input, language: "en" }).ops)).not.toContain("第一句。")
    const chinese = texts(layout({ ...input, language: "zh" }).ops)
    expect(chinese).toContain("第一句。")
    expect(chinese).not.toContain("First line of the note.")
    expect(chinese).toContain("Second line.")
  })

  it("puts the note above the lines, larger and brighter", () => {
    const { ops } = layout(input)
    const note = textOp(ops, "Why it matters.")
    const line = textOp(ops, "First line of the note.")
    expect(note.y).toBeLessThan(line.y)
    expect(note.style.size).toBeGreaterThan(line.style.size)
    expect(note.style.color).toBe("fg")
    expect(line.style.color).toBe("caption")
  })

  it("sets the lines at 30/38, a translation under English at 24/36, and Chinese alone at 26/38", () => {
    const { ops } = layout(input)
    expect(textOp(ops, "First line of the note.").style).toMatchObject({ size: 30, lineHeight: 38 })
    expect(textOp(ops, "第一句。").style).toMatchObject({ size: 24, lineHeight: 36, color: "caption" })
    const chinese = layout({ ...input, language: "zh" }).ops
    expect(textOp(chinese, "第一句。").style).toMatchObject({ size: 26, lineHeight: 38 })
  })

  it("starts with the lines when there is no note", () => {
    const { ops } = layout({ ...input, body: "  " })
    expect(texts(ops)).not.toContain("  ")
    expect(textOp(ops, "First line of the note.").y).toBe(
      textOp(layout(input).ops, "First line of the note.").y - 52 - 56,
    )
  })

  it("marks the lines with the icon alone, no vertical rule", () => {
    const { ops } = layout(input)
    expect(ops.filter(op => op.kind === "icon")).toHaveLength(1)
    expect(ops.filter(op => op.kind === "divider" && op.height > op.width)).toEqual([])
    expect(textOp(ops, "Episode name").y).toBeGreaterThan(textOp(ops, "Second line.").y)
  })

  it("puts the icon on its own row over the quote, the quote and source flush with the note", () => {
    const { ops } = layout(input)
    const icon = ops.find(op => op.kind === "icon")!
    const quote = textOp(ops, "First line of the note.")
    expect(icon.x).toBe(80)
    expect(quote.x).toBe(80)
    expect(quote.y).toBe(icon.y + icon.size + 20)
    expect(ops.find(op => op.kind === "cover")!.x).toBe(80)
  })

  it("starts 80 from the top, as from the other edges", () => {
    expect(textOp(layout(input).ops, "Why it matters.").y).toBe(80)
  })

  it("rules the full content width 48 under the source and 48 over the footer", () => {
    const { ops } = layout(input)
    const cover = ops.find(op => op.kind === "cover")!
    const divider = ops.find(op => op.kind === "divider")!
    const qr = ops.find(op => op.kind === "qr")!
    expect(divider).toMatchObject({ x: 80, width: IMAGE_WIDTH - 160, height: 2 })
    expect(divider.y).toBe(cover.y + cover.size + 48)
    expect(qr.y).toBe(divider.y + divider.height + 48)
  })

  it("sets Voxbatim alone on the QR code's bottom, with no logo and no scan line", () => {
    const { ops, height } = layout(input)
    const qr = ops.find(op => op.kind === "qr")!
    const brand = textOp(ops, "Voxbatim")
    expect(brand.baseline).toBe(true)
    expect(brand.y).toBe(qr.y + qr.size)
    expect(brand.style).toMatchObject({ size: 30, lineHeight: 38, weight: 500 })
    expect(brand.x).toBe(80)
    expect(qr.size).toBe(QR)
    expect(texts(ops)).not.toContain("Scan to listen")
    expect(ops.map(op => op.kind)).not.toContain("logo")
    expect(height).toBe(qr.y + qr.size + 80)
  })

  it("keeps everything inside the image", () => {
    const image = layout(input)
    for (const op of image.ops) {
      const bottom = op.kind === "text" ? op.y + op.style.lineHeight : "size" in op ? op.y + op.size : op.y + op.height
      expect(bottom).toBeLessThanOrEqual(image.height)
    }
  })
})
