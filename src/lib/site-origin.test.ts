import { describe, expect, it } from "vitest"

import { siteOrigin } from "./site-origin"

describe("siteOrigin", () => {
  it("takes the address you set, without a trailing slash", () => {
    expect(siteOrigin("https://podcast.example/", "my-site.vercel.app")).toBe("https://podcast.example")
  })

  it("falls back to the domain Vercel names, which has no protocol", () => {
    expect(siteOrigin(undefined, "my-site.vercel.app")).toBe("https://my-site.vercel.app")
    expect(siteOrigin("", "my-site.vercel.app")).toBe("https://my-site.vercel.app")
  })

  it("is the dev server when neither is set", () => {
    expect(siteOrigin()).toBe("http://localhost:3001")
  })
})
