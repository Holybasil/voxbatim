import { describe, expect, it, vi } from "vitest"

import { type WordSearch, everyWordFound } from "./every-word-found"

const LINES = ["We all have hobbies.", "Humans and the weather.", "The cat sat."]

const wordsOf = (content: string) => content.split(/\s+/).map(word => word.toLowerCase().replace(/[^a-z']/g, ""))

const pagefind = (lines: string[]): WordSearch =>
  vi.fn(async (query: string) => {
    const quoted = query.startsWith('"')
    const typed = query.replaceAll('"', "").toLowerCase()
    const results = lines.flatMap((content, line) => {
      const words = wordsOf(content)
      const at = words.findIndex(word =>
        quoted ? word === typed : word.startsWith(typed) || (word.length > 1 && typed.startsWith(word)),
      )
      return at === -1 ? [] : [{ data: async () => ({ url: `/${line}`, content, locations: [at] }) }]
    })
    return { results }
  })

const live = () => new AbortController().signal

describe("everyWordFound", () => {
  it("finds a word Pagefind matches as written", async () => {
    expect(await everyWordFound("hobbies", live(), pagefind(LINES))).toBe(true)
  })

  it("finds a word the reader is still typing", async () => {
    expect(await everyWordFound("hum", live(), pagefind(LINES))).toBe(true)
  })

  it("refuses a word Pagefind only swapped for a shorter one it starts with", async () => {
    expect(await everyWordFound("thermostat", live(), pagefind(LINES))).toBe(false)
  })

  it("refuses a query when any one of its words has no real match", async () => {
    expect(await everyWordFound("the zzqx", live(), pagefind(LINES))).toBe(false)
    expect(await everyWordFound("the cat", live(), pagefind(LINES))).toBe(true)
  })

  it("takes a quoted phrase as it is, asking nothing", async () => {
    const search = pagefind(LINES)
    expect(await everyWordFound('"the thermostat"', live(), search)).toBe(true)
    expect(search).not.toHaveBeenCalled()
  })

  it("stops when the query was abandoned", async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(everyWordFound("the", controller.signal, pagefind(LINES))).rejects.toThrow()
  })
})
