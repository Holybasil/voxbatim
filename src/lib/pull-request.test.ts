import { afterEach, describe, expect, it, vi } from "vitest"

const ROW = { slug: "why-having-hobbies" }

const isRow = (value: unknown): value is typeof ROW => typeof value === "object" && value !== null

describe("request", () => {
  const freshPull = async (me: unknown) => {
    vi.resetModules()
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} })
    const pull = await import("./pull")
    const { getQueryClient } = await import("./query-client")
    if (me !== undefined) getQueryClient().setQueryData(["me"], me)
    return pull
  }

  const ME = { sub: "111", email: "", name: "", picture: "" }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("sends nothing once this visit found nobody signed in, and answers as a refusal would", async () => {
    const asked = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ notes: [ROW] }) }) as Response)
    vi.stubGlobal("fetch", asked)
    const { request, pullRows, SignedOut, knownSignedOut } = await freshPull(null)

    expect(knownSignedOut()).toBe(true)
    await expect(request("/api/notes")).rejects.toBeInstanceOf(SignedOut)
    expect(await pullRows("/api/notes", "notes", isRow)).toEqual({
      reach: "signed-out",
      rows: [],
    })
    expect(asked).not.toHaveBeenCalled()
  })

  it("still asks while who is signed in is unknown, or someone is", async () => {
    for (const me of [undefined, ME]) {
      const asked = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ notes: [ROW] }) }) as Response)
      vi.stubGlobal("fetch", asked)
      const { pullRows, knownSignedOut } = await freshPull(me)

      expect(knownSignedOut()).toBe(false)
      expect(await pullRows("/api/notes", "notes", isRow)).toEqual({ reach: "ok", rows: [ROW] })
      expect(asked).toHaveBeenCalledTimes(1)
    }
  })
})
