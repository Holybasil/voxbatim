import fs from "fs"
import path from "path"
import { describe, expect, it } from "vitest"

import { parseSentenceRows } from "./episode-assets"
import { episodeIntent } from "./episode-intent"
import {
  MIN_MODULE_PIXELS,
  QR_QUIET_MODULES,
  logoModules,
  noteHref,
  noteLink,
  qrCode,
  qrPixels,
  sharedNoteLink,
  shortEpisodeLink,
  shortNoteLink,
} from "./note-link"
import { findArrival } from "./sentence-audio"
import { PRODUCTION_ORIGIN } from "./site-origin"

const MAX_QR_PIXELS = 300

const ROOT = path.join(process.cwd(), "public", "podcast-folder")
const SAMPLE = {
  slug: "a-made-up-episode",
  id: 1,
  rows: [
    "Welcome back to the show.",
    "Yeah.",
    "Today we are talking about how a small team decides what not to build, and why that is harder than it sounds.",
    "So where do you start?",
    "Yeah.",
    "I start with the people who asked for it.",
    "“What would you do without it?” is the question I ask first, every single time.",
    "Yeah.",
  ].map((text, index) => ({
    startTime: `00:00:${String(index * 5).padStart(2, "0")}.000`,
    endTime: `00:00:${String(index * 5 + 5).padStart(2, "0")}.000`,
    text,
  })),
}
const shipped = (
  JSON.parse(fs.readFileSync(path.join(ROOT, "index.json"), "utf-8")) as { slug: string; id: number }[]
).map(({ slug, id }) => ({
  slug,
  id,
  rows: parseSentenceRows(fs.readFileSync(path.join(ROOT, slug, "index.csv"), "utf-8")),
}))

describe("noteLink", () => {
  it("points at the production site and carries only the line, never the note", () => {
    const { slug, rows } = SAMPLE
    rows.forEach((_, index) => {
      const url = new URL(noteLink(slug, rows, index))
      expect(url.origin).toBe(PRODUCTION_ORIGIN)
      expect(url.pathname).toBe(`/podcasts/${slug}`)
      expect([...url.searchParams.keys()].every(key => key === "from" || key === "n")).toBe(true)
    })
  })
})

describe("shortNoteLink", () => {
  it("is /p/<id> on the production site with the long link's query", () => {
    const { slug, id, rows } = SAMPLE
    rows.forEach((_, index) => {
      const url = new URL(shortNoteLink(id, rows, index))
      expect(url.origin).toBe(PRODUCTION_ORIGIN)
      expect(url.pathname).toBe(`/p/${id}`)
      expect(url.search).toBe(new URL(noteLink(slug, rows, index)).search)
    })
  })

  it("opens the episode alone when there is no line", () => {
    expect(shortEpisodeLink(21)).toBe(`${PRODUCTION_ORIGIN}/p/21`)
  })
})

describe("sharedNoteLink", () => {
  const { slug, id, rows } = SAMPLE

  it("shares the short link of the line, or of the episode when the line is gone", () => {
    expect(sharedNoteLink(slug, id, rows, 3)).toBe(shortNoteLink(id, rows, 3))
    expect(sharedNoteLink(slug, id, null, null)).toBe(shortEpisodeLink(id))
  })

  it("falls back to the long link for an episode no longer listed", () => {
    expect(sharedNoteLink(slug, undefined, rows, 3)).toBe(noteLink(slug, rows, 3))
    expect(sharedNoteLink(slug, undefined, null, null)).toBe(`${PRODUCTION_ORIGIN}/podcasts/${slug}`)
  })
})

describe("logoModules", () => {
  it("clears an odd, centred square about 28% of the code's side", () => {
    for (const size of [33, 37, 41, 45, 49, 77]) {
      const modules = logoModules(size)
      expect(modules % 2).toBe(1)
      expect(Math.abs(modules / size - 0.28)).toBeLessThan(0.03)
    }
  })
})

describe("a note's link on every line of the sample and of your episodes", () => {
  it("opens the line it was made from", () => {
    const wrong: string[] = []
    for (const { slug, rows } of [SAMPLE, ...shipped]) {
      rows.forEach((row, index) => {
        const href = noteHref(slug, rows, index)
        const found = findArrival(rows, episodeIntent(href.slice(href.indexOf("?"))))
        if (!found?.ok || found.index !== index) wrong.push(`${slug}#${index} ${row.text}`)
      })
    }
    expect(wrong).toEqual([])
  }, 0)

  it(`draws every QR code with modules of at least ${MIN_MODULE_PIXELS}px and no larger than ${MAX_QR_PIXELS}px`, () => {
    let largest = 0
    let densest = ""
    for (const { id, rows } of [SAMPLE, ...shipped]) {
      rows.forEach((_, index) => {
        const link = shortNoteLink(id, rows, index)
        const { size } = qrCode(link)
        expect(qrPixels(size) / (size + QR_QUIET_MODULES * 2)).toBeGreaterThanOrEqual(MIN_MODULE_PIXELS)
        if (qrPixels(size) > largest) [largest, densest] = [qrPixels(size), link]
      })
    }
    expect(largest, densest).toBeLessThanOrEqual(MAX_QR_PIXELS)
  }, 0)
})
