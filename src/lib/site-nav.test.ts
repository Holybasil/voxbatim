import { describe, expect, it } from "vitest"

import { navFor, tabsFor } from "./site-nav"

describe("navFor", () => {
  it("lights the Records tab on Records and has no back on any screen", () => {
    const records = {
      tab: "records",
      phoneTab: "records",
      wideBack: null,
      phoneBack: null,
    }
    expect(navFor("/records")).toEqual(records)
    expect(navFor("/records/2026-11-20")).toEqual(records)
    expect(navFor("/records/week/2026-11-16/")).toEqual(records)
    expect(navFor("/records/2026-11-20/saved")).toEqual(records)
    expect(navFor("/recordsx")).toEqual({
      tab: null,
      phoneTab: null,
      wideBack: null,
      phoneBack: null,
    })
  })

  it("lights the tab of each top-level page and gives it no back", () => {
    expect(navFor("/")).toEqual({ tab: "home", phoneTab: "home", wideBack: null, phoneBack: null })
    expect(navFor("/collection").tab).toBeNull()
    expect(navFor("/notes")).toEqual({
      tab: "notes",
      phoneTab: "notes",
      wideBack: null,
      phoneBack: null,
    })
    expect(navFor("/review")).toEqual({
      tab: "review",
      phoneTab: "review",
      wideBack: null,
      phoneBack: null,
    })
  })

  it("treats Episodes and All channels as Home's children when signed in", () => {
    for (const path of ["/episodes", "/channels"]) {
      const place = navFor(path)
      expect(place).toMatchObject({ tab: "home", phoneTab: "home" })
      expect(place.wideBack?.href).toBe("/")
      expect(place.phoneBack?.href).toBe("/")
    }
  })

  it("gives Episodes and All channels their own tabs when signed out, Home's back only on a phone", () => {
    expect(navFor("/episodes", true)).toMatchObject({ tab: "episodes", phoneTab: "home", wideBack: null })
    expect(navFor("/episodes", true).phoneBack?.href).toBe("/")
    expect(navFor("/channels", true)).toMatchObject({ tab: "channels", phoneTab: "home", wideBack: null })
    expect(navFor("/channels", true).phoneBack?.href).toBe("/")
  })

  it("leads back to All channels from a channel page, lighting Home or Channels", () => {
    const slug = "/channels/lennys-podcast-product-career-growth"
    expect(navFor(slug).tab).toBe("home")
    expect(navFor(slug, true).tab).toBe("channels")
    for (const place of [navFor(slug), navFor(slug, true)]) {
      expect(place.phoneTab).toBe("home")
      expect(place.wideBack?.href).toBe("/channels")
      expect(place.phoneBack?.href).toBe("/channels")
    }
  })

  it("keeps Notes lit on an episode's notes and leads back to all notes", () => {
    const place = navFor("/notes/inside-the-black-box-of-ai")
    expect(place).toMatchObject({ tab: "notes", phoneTab: "notes" })
    expect(place.wideBack?.href).toBe("/notes")
    expect(place.phoneBack?.href).toBe("/notes")
    expect(navFor("/notes/a/b").tab).toBeNull()
  })

  it("ignores a trailing slash", () => {
    expect(navFor("/review/").tab).toBe("review")
  })

  it("lights nothing on a page outside the tabs", () => {
    expect(navFor("/podcasts/x")).toEqual({
      tab: null,
      phoneTab: null,
      wideBack: null,
      phoneBack: null,
    })
  })
})

describe("tabsFor", () => {
  it("shows the library tabs signed out and the reader's own tabs signed in", () => {
    expect(tabsFor(true).map(tab => tab.id)).toEqual(["home", "episodes", "channels"])
    expect(tabsFor(false).map(tab => tab.id)).toEqual(["home", "notes", "review", "records"])
    expect(tabsFor(false).find(tab => tab.id === "records")?.href).toBe("/records")
  })
})
