import fs from "fs"
import path from "path"
import "server-only"

import { parseSentenceRows } from "./episode-assets"
import { type Mp3Layout, clipRange, firstFrame, id3Length, readLayout, wholeFrames } from "./mp3-range"
import type { SentenceRow } from "./sentence-audio"

const ROOT = path.join(process.cwd(), "public", "podcast-folder")
const SLUG = /^[a-z0-9][a-z0-9-]*$/

const readText = (slug: string, file: string) => fs.promises.readFile(path.join(ROOT, slug, file), "utf-8")

export const readEpisodeRows = async (slug: string): Promise<SentenceRow[] | null> => {
  if (!SLUG.test(slug)) return null
  try {
    return parseSentenceRows(await readText(slug, "index.csv"))
  } catch {
    return null
  }
}

export const readAudioURL = async (slug: string): Promise<string | null> => {
  if (!SLUG.test(slug)) return null
  try {
    const audioURL: unknown = JSON.parse(await readText(slug, "index.json"))?.audioURL
    return typeof audioURL === "string" && audioURL !== "" ? audioURL : null
  } catch {
    return null
  }
}

const fetchRange = async (url: string, from: number, to: number) => {
  const response = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } })
  if (response.status !== 206) throw new Error(`range ${from}-${to}: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

const FIRST_FRAME_BYTES = 4096
const layouts = new Map<string, Promise<Mp3Layout | null>>()

const layoutOf = (url: string) => {
  const known = layouts.get(url)
  if (known) return known
  const pending = (async () => {
    const id3End = id3Length(await fetchRange(url, 0, 9))
    return readLayout(await fetchRange(url, id3End, id3End + FIRST_FRAME_BYTES - 1), id3End)
  })()
  layouts.set(url, pending)
  pending.catch(() => layouts.delete(url))
  return pending
}

export const CLIP_PADDING_SECONDS = 0.15

export const fetchClip = async (audioURL: string, startSeconds: number, endSeconds: number) => {
  const layout = await layoutOf(audioURL)
  if (!layout) return null
  const { from, to } = clipRange(
    layout,
    Math.max(0, startSeconds - CLIP_PADDING_SECONDS),
    endSeconds + CLIP_PADDING_SECONDS,
  )
  const bytes = await fetchRange(audioURL, from, to)
  const start = firstFrame(bytes, layout)
  if (start < 0) return null
  return bytes.slice(start, wholeFrames(bytes, start, layout))
}
