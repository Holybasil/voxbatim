import { IS_CHINESE } from "../../shared/language.ts"
import { sans } from "./fonts"
import {
  type DrawOp,
  type NoteImageInput,
  STYLES,
  type TextStyle,
  fitsCanvas,
  layoutNoteImage,
} from "./note-image-layout"
import { QR_QUIET_MODULES, logoModules, qrCode, qrPixels } from "./note-link"

const LOGO_URL = "/voxbatim-mark.svg"
const LOGO_INSET = 0.1
const CAPTION_ALPHA = 0.75
const DIVIDER_ALPHA = 0.1

const BIG_WAVE = [
  "M2 14c.6.5 1.2 1 2.5 1 .633 0 1.106-.128 1.5-.32",
  "M2 20c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1",
  "M2 7.383C4.583 5.313 6.397 3 10 3c1.984 0 3.63 1.083 3.946 2.504.06.27-.17.496-.446.496a1 1 0 1 0 0 9c3 0 3-2 6-2 1.3 0 1.9.5 2.5 1",
]

const family = (style: TextStyle) =>
  `${style.learner && IS_CHINESE ? '"LXGW WenKai GB Quotes", ' : ""}${sans.style.fontFamily}, "LXGW WenKai GB", sans-serif`

const fontOf = (style: TextStyle) => `${style.weight} ${style.size}px ${family(style)}`

const token = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

const loadChineseFont = () => import("@/assets/css/chinese-font.css")

export const loadImageFonts = async (input: NoteImageInput) => {
  if (IS_CHINESE) await loadChineseFont()
  const text = [
    ...input.lines.flatMap(line => [line.text, line.zh ?? ""]),
    input.body,
    input.name,
    input.show,
    "Voxbatim",
  ].join("")
  const loaded = await Promise.all(Object.values(STYLES).map(style => document.fonts.load(fontOf(style), text)))
  return loaded.every(faces => faces.length > 0)
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>(resolve => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })

const drawQr = (
  context: CanvasRenderingContext2D,
  code: ReturnType<typeof qrCode>,
  logo: HTMLImageElement | null,
  tile: string,
  x: number,
  y: number,
) => {
  const size = qrPixels(code.size)
  const cell = size / (code.size + QR_QUIET_MODULES * 2)
  context.fillStyle = "#fff"
  context.fillRect(x, y, size, size)
  context.fillStyle = "#000"
  const origin = QR_QUIET_MODULES * cell
  for (let row = 0; row < code.size; row++) {
    for (let column = 0; column < code.size; column++) {
      if (!code.get(column, row)) continue
      const left = Math.round(x + origin + column * cell)
      const top = Math.round(y + origin + row * cell)
      context.fillRect(
        left,
        top,
        Math.round(x + origin + (column + 1) * cell) - left,
        Math.round(y + origin + (row + 1) * cell) - top,
      )
    }
  }
  if (!logo) return
  const modules = logoModules(code.size)
  const first = (code.size - modules) / 2
  const left = Math.round(x + origin + first * cell)
  const top = Math.round(y + origin + first * cell)
  const side = Math.round(x + origin + (first + modules) * cell) - left
  context.fillStyle = tile
  context.beginPath()
  context.roundRect(left, top, side, side, cell * 1.5)
  context.fill()
  const scale = (side * (1 - LOGO_INSET * 2)) / Math.max(logo.naturalWidth, logo.naturalHeight)
  const width = logo.naturalWidth * scale
  const height = logo.naturalHeight * scale
  context.drawImage(logo, left + (side - width) / 2, top + (side - height) / 2, width, height)
}

const drawIcon = (context: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) => {
  context.save()
  context.translate(x, y)
  context.scale(size / 24, size / 24)
  context.strokeStyle = color
  context.lineWidth = 1.5
  context.lineCap = "round"
  context.lineJoin = "round"
  for (const path of BIG_WAVE) context.stroke(new Path2D(path))
  context.restore()
}

export const renderNoteImage = async (input: NoteImageInput, coverURL: string | null, link: string) => {
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("2d")
  if (!context) throw new Error("no canvas")
  const measure = (text: string, style: TextStyle) => {
    context.font = fontOf(style)
    return context.measureText(text).width
  }
  const code = qrCode(link)
  const { width, height, ops } = layoutNoteImage(input, qrPixels(code.size), measure)
  if (!fitsCanvas({ width, height })) throw new Error("note too long for one image")
  canvas.width = width
  canvas.height = height

  const fg = token("--color-fg", "#fafafa")
  const colors = {
    fg,
    soft: token("--color-fg-soft", "#e7e5e4"),
    muted: token("--color-fg-muted", "#a8a29e"),
    faint: token("--color-fg-faint", "#78716c"),
    caption: fg,
  }
  context.fillStyle = token("--color-panel", "#1c1c1c")
  context.fillRect(0, 0, width, height)

  const [cover, logo] = await Promise.all([coverURL ? loadImage(coverURL) : null, loadImage(LOGO_URL)])
  for (const op of ops as DrawOp[]) {
    if (op.kind === "text") {
      context.font = fontOf(op.style)
      context.fillStyle = colors[op.style.color]
      context.globalAlpha = op.style.color === "caption" ? CAPTION_ALPHA : 1
      context.textAlign = "left"
      context.textBaseline = op.baseline ? "alphabetic" : "middle"
      context.fillText(op.text, op.x, op.baseline ? op.y : op.y + op.style.lineHeight / 2)
      context.globalAlpha = 1
    } else if (op.kind === "divider") {
      context.fillStyle = fg
      context.globalAlpha = DIVIDER_ALPHA
      context.fillRect(op.x, op.y, op.width, op.height)
      context.globalAlpha = 1
    } else if (op.kind === "icon") {
      context.globalAlpha = CAPTION_ALPHA
      drawIcon(context, op.x, op.y, op.size, colors.caption)
      context.globalAlpha = 1
    } else if (op.kind === "cover") {
      if (!cover) continue
      context.save()
      context.beginPath()
      context.roundRect(op.x, op.y, op.size, op.size, 16)
      context.clip()
      context.drawImage(cover, op.x, op.y, op.size, op.size)
      context.restore()
    } else drawQr(context, code, logo, token("--color-raised", "#27272a"), op.x, op.y)
  }

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("no image"))), "image/png"),
  )
  return { blob, width, height }
}
