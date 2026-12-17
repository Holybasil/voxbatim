import type { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"

const ROW = {
  slug: "why-having-hobbies",
  positionSeconds: 120,
  durationSeconds: 2243,
  updatedAt: "2026-08-01T00:00:00.000Z",
}

const storageWith = (entries: Record<string, string>) => {
  const items = new Map(Object.entries(entries))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

const persistedProgress = (rows: unknown[]) =>
  JSON.stringify({
    buster: "2",
    timestamp: Date.now(),
    clientState: {
      mutations: [],
      queries: [{ queryKey: ["progress"], queryHash: '["progress"]', state: { data: { reach: "ok", rows } } }],
    },
  })

const freshCache = async (storage: ReturnType<typeof storageWith>) => {
  vi.resetModules()
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, localStorage: storage })
  return import("./account-cache")
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("persister", () => {
  it("restores an episode put back just before a reload as unplayed", async () => {
    const storage = storageWith({
      "voxbatim:account-cache": persistedProgress([ROW]),
      "voxbatim:put-backs": JSON.stringify([{ slug: ROW.slug, at: Date.now() }]),
    })
    const { persister } = await freshCache(storage)

    const restored = await persister.restoreClient()

    expect(restored?.clientState.queries[0].state.data).toEqual({
      reach: "ok",
      rows: [{ ...ROW, positionSeconds: 0 }],
    })
  })
})

describe("forgetAccountCache", () => {
  it("forgets put-backs with the rest of the account's cache", async () => {
    const storage = storageWith({ "voxbatim:put-backs": JSON.stringify([{ slug: ROW.slug, at: Date.now() }]) })
    const { forgetAccountCache } = await freshCache(storage)

    await forgetAccountCache({ removeQueries: () => {} } as unknown as QueryClient)

    expect(storage.items.has("voxbatim:put-backs")).toBe(false)
  })
})

describe("signedInElsewhere", () => {
  const ASKED = 1_000
  const blob = (queries: { queryKey: unknown[]; state: { data: unknown; dataUpdatedAt?: number } }[]) =>
    JSON.stringify({ buster: "2", timestamp: Date.now(), clientState: { mutations: [], queries } })

  it("says yes when another tab learned who is signed in after this tab was told nobody is", async () => {
    const { signedInElsewhere } = await freshCache(storageWith({}))

    expect(
      signedInElsewhere(
        blob([
          { queryKey: ["me"], state: { data: { sub: "111" }, dataUpdatedAt: ASKED + 1 } },
          { queryKey: ["progress"], state: { data: null } },
        ]),
        ASKED,
      ),
    ).toBe(true)
  })

  it("says no for an answer older than this tab's, so a tab that missed its own sign-out cannot keep asking", async () => {
    const { signedInElsewhere } = await freshCache(storageWith({}))

    expect(
      signedInElsewhere(blob([{ queryKey: ["me"], state: { data: { sub: "111" }, dataUpdatedAt: ASKED - 1 } }]), ASKED),
    ).toBe(false)
    expect(signedInElsewhere(blob([{ queryKey: ["me"], state: { data: { sub: "111" } } }]), ASKED)).toBe(false)
  })

  it("says no for a cache without anyone signed in, a broken one, or none", async () => {
    const { signedInElsewhere } = await freshCache(storageWith({}))

    expect(
      signedInElsewhere(
        blob([{ queryKey: ["progress"], state: { data: { reach: "ok", rows: [] }, dataUpdatedAt: ASKED + 1 } }]),
        ASKED,
      ),
    ).toBe(false)
    expect(signedInElsewhere(blob([]), ASKED)).toBe(false)
    expect(signedInElsewhere("{not json", ASKED)).toBe(false)
    expect(signedInElsewhere(JSON.stringify({ clientState: null }), ASKED)).toBe(false)
    expect(signedInElsewhere(null, ASKED)).toBe(false)
  })
})
