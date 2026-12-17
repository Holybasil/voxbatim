import { describe, expect, it } from "vitest"

import { shortLinkRedirects, shortPath } from "./short-link"

const list = [
  { id: 1, slug: "first-episode" },
  { id: 21, slug: "inside-the-black-box" },
]

describe("shortLinkRedirects", () => {
  it("sends /p/<id> to its episode, temporarily so a renamed slug is never cached", () => {
    expect(shortLinkRedirects(list)).toEqual([
      { source: "/p/1", destination: "/podcasts/first-episode", permanent: false },
      { source: "/p/21", destination: "/podcasts/inside-the-black-box", permanent: false },
    ])
  })

  it("leaves an episode without an id out", () => {
    expect(shortLinkRedirects([{ slug: "no-id" }])).toEqual([])
  })

  it("matches the path shortPath builds", () => {
    expect(shortLinkRedirects(list)[1].source).toBe(shortPath(21))
  })
})
