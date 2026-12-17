import { afterEach, describe, expect, it, vi } from "vitest"

const freshSync = async () => {
  vi.resetModules()
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} })
  const sync = await import("./listening-sync")
  const { getQueryClient } = await import("./query-client")
  const { LISTENING_KEY } = await import("./account-keys")
  return { ...sync, client: getQueryClient(), LISTENING_KEY }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const responds = (body: unknown, { ok = true, status = 200 } = {}) =>
  ({ ok, status, json: async () => body }) as Response

const SLUG = "why-having-hobbies"

describe("saveListening", () => {
  it("posts the slug and the seconds, and nothing else, as a request that outlives the page", async () => {
    const { saveListening } = await freshSync()
    const asked = vi.fn(async () => responds(null, { status: 204 }))
    vi.stubGlobal("fetch", asked)

    expect(await saveListening(SLUG, 15.25)).toBe("sent")

    const [url, init] = asked.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/api/listening")
    expect(init.method).toBe("POST")
    expect(init.keepalive).toBe(true)
    expect(JSON.parse(String(init.body))).toEqual({ slug: SLUG, seconds: 15.25 })
  })

  it("calls a server or network failure unreachable, so the seconds are kept for the next send", async () => {
    const { saveListening } = await freshSync()
    const asked = vi
      .fn()
      .mockImplementationOnce(async () => responds(null, { ok: false, status: 503 }))
      .mockImplementationOnce(async () => {
        throw new Error("offline")
      })
    vi.stubGlobal("fetch", asked)

    expect(await saveListening(SLUG, 15)).toBe("unreachable")
    expect(await saveListening(SLUG, 15)).toBe("unreachable")
  })

  it("marks the listening totals stale once a send lands, and only then", async () => {
    const { saveListening, client, LISTENING_KEY } = await freshSync()
    client.setQueryData(LISTENING_KEY, { reach: "ok", rows: [] })
    const stale = () => client.getQueryState(LISTENING_KEY)?.isInvalidated
    const asked = vi
      .fn()
      .mockImplementationOnce(async () => responds(null, { ok: false, status: 503 }))
      .mockImplementationOnce(async () => responds(null, { status: 204 }))
    vi.stubGlobal("fetch", asked)

    await saveListening(SLUG, 15)
    expect(stale()).toBe(false)

    await saveListening(SLUG, 15)
    expect(stale()).toBe(true)
  })

  it("calls a refusal refused, so a send that can never succeed is not retried", async () => {
    const { saveListening } = await freshSync()
    const asked = vi
      .fn()
      .mockImplementationOnce(async () => responds(null, { ok: false, status: 401 }))
      .mockImplementationOnce(async () => responds(null, { ok: false, status: 400 }))
    vi.stubGlobal("fetch", asked)

    expect(await saveListening(SLUG, 15)).toBe("refused")
    expect(await saveListening(SLUG, 15)).toBe("refused")
  })

  it("sends nothing once this visit found nobody signed in, and drops the seconds as a refusal would", async () => {
    const { saveListening, client } = await freshSync()
    client.setQueryData(["me"], null)
    const asked = vi.fn(async () => responds(null, { status: 204 }))
    vi.stubGlobal("fetch", asked)

    expect(await saveListening(SLUG, 15)).toBe("refused")
    expect(asked).not.toHaveBeenCalled()
  })
})
