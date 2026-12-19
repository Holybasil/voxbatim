import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  carriesCrashSwitch,
  decodeEntities,
  episodePageProblems,
  listPayloadProblems,
  pageTitleProblem,
  titleOf,
} from "./build-checks.ts"

const rows = count => Array.from({ length: count }, (_, index) => `<div data-index="${index}">line</div>`).join("")

const episodeHtml = ({ title, heading, rowCount }) =>
  `<html><head><title>${title}</title></head><body><h1 class="text-heading">${heading}</h1>${rows(rowCount)}</body></html>`

describe("decodeEntities", () => {
  it("decodes named, decimal and hex entities", () => {
    assert.equal(decodeEntities("Lenny&#x27;s &amp; &#39;x&#39; &quot;y&quot;"), `Lenny's & 'x' "y"`)
  })

  it("leaves an unknown entity alone", () => {
    assert.equal(decodeEntities("a &bogus; b"), "a &bogus; b")
  })
})

describe("titleOf", () => {
  it("returns the decoded title, or null without one", () => {
    assert.equal(titleOf("<title>Lenny&#x27;s · Voxbatim</title>"), "Lenny's · Voxbatim")
    assert.equal(titleOf("<html></html>"), null)
  })
})

describe("pageTitleProblem", () => {
  it("accepts the bare site name and a page name before it", () => {
    assert.equal(pageTitleProblem("<title>Voxbatim</title>"), null)
    assert.equal(pageTitleProblem("<title>Episodes · Voxbatim</title>"), null)
  })

  it("reports a missing or foreign title", () => {
    assert.match(pageTitleProblem("<html></html>")!, /no <title>/)
    assert.match(pageTitleProblem("<title>Create Next App</title>")!, /does not end with/)
  })
})

describe("episodePageProblems", () => {
  const name = "Lenny's guide & more"

  it("passes a page with its title, heading and caption rows", () => {
    const html = episodeHtml({
      title: "Lenny&#x27;s guide &amp; more · Voxbatim",
      heading: "Lenny&#x27;s guide &amp; more",
      rowCount: 17,
    })
    assert.deepEqual(episodePageProblems(html, name), [])
  })

  it("reports a page that prerendered only the loading skeleton", () => {
    const html = episodeHtml({ title: "Voxbatim", heading: "Home", rowCount: 0 })
    const problems = episodePageProblems(html, name)
    assert.equal(problems.length, 3)
    assert.match(problems[0], /title is "Voxbatim"/)
    assert.match(problems[1], /no <h1>/)
    assert.match(problems[2], /prerenders 0 caption rows/)
  })
})

describe("listPayloadProblems", () => {
  it("accepts style and font hints and the home page's two pull preloads", () => {
    const text = [
      ':HL["/_next/static/chunks/a.css","style"]',
      '<link rel="preload" href="/api/progress" as="fetch" crossorigin=""/>',
      '<link rel="preload" href="/api/completions" as="fetch" crossorigin=""/>',
      '<link rel="preload" href="/_next/static/media/a.woff2" as="font"/>',
    ].join("\n")
    assert.deepEqual(listPayloadProblems(text), [])
  })

  it("reports a fetch hint in a client payload", () => {
    assert.deepEqual(listPayloadProblems(':HL["/api/progress","fetch",{"crossOrigin":""}]'), [
      "carries a fetch preload hint for /api/progress",
    ])
  })

  it("reports another fetch preload and any word-times file", () => {
    const text =
      '<link rel="preload" href="/api/listening" as="fetch"/><link rel="preload" href="/podcast-folder/x/index.words.json" as="fetch"/>'
    assert.deepEqual(listPayloadProblems(text), [
      "preloads /api/listening",
      "preloads /podcast-folder/x/index.words.json",
      "mentions index.words.json",
    ])
  })
})

describe("carriesCrashSwitch", () => {
  it("finds the crash switch's error text", () => {
    assert.equal(carriesCrashSwitch("throw new Error(`Crash switch: ${e}`)"), true)
    assert.equal(carriesCrashSwitch("throw new Error(e)"), false)
  })
})
