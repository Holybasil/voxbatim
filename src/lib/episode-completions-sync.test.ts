import { afterEach, describe, expect, it, vi } from "vitest"

const freshSync = async () => {
  vi.resetModules()
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} })
  const sync = await import("./episode-completions-sync")
  const { getQueryClient } = await import("./query-client")
  const { MutationObserver } = await import("@tanstack/react-query")
  const { COMPLETIONS_KEY } = await import("./account-keys")
  const client = getQueryClient()
  const pulled = () =>
    client.getQueryData<{ reach: string; rows: { slug: string }[]; unconfirmed?: true }>(COMPLETIONS_KEY)
  return { ...sync, client, MutationObserver, COMPLETIONS_KEY, pulled }
}

const responds = (body: unknown, { ok = true, status = 200 } = {}) =>
  ({ ok, status, json: async () => body }) as Response

const ROW = { slug: "why-having-hobbies", finishedAt: "2026-09-09T12:00:00.000Z" }
const OTHER = { slug: "on-point-on-brand", finishedAt: "2026-09-01T12:00:00.000Z" }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("pullCompletions", () => {
  it("reports a signed-out reader and drops whatever rows it had", async () => {
    const asked = vi
      .fn()
      .mockImplementationOnce(async () => responds({ completions: [ROW] }))
      .mockImplementationOnce(async () => responds({ error: "unauthenticated" }, { ok: false, status: 401 }))
    vi.stubGlobal("fetch", asked)
    const { pullCompletions, completionForSlug } = await freshSync()

    expect(await pullCompletions()).toBe("ok")
    expect(await pullCompletions()).toBe("signed-out")
    expect(completionForSlug(ROW.slug)).toBeUndefined()
  })

  it("tells a paused database apart from an unreachable server", async () => {
    const asked = vi
      .fn()
      .mockImplementationOnce(async () =>
        responds({ error: "paused", until: "2027-01-01" }, { ok: false, status: 503 }),
      )
      .mockImplementationOnce(async () => responds({ error: "storage unavailable" }, { ok: false, status: 503 }))
    vi.stubGlobal("fetch", asked)
    const { pullCompletions } = await freshSync()

    expect(await pullCompletions()).toBe("paused")
    expect(await pullCompletions()).toBe("unreachable")
  })

  it("drops a row the server sent that is not a completion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responds({ completions: [ROW, { slug: "broken" }, { finishedAt: "2026-01-01" }] })),
    )
    const { pullCompletions, pulled } = await freshSync()

    await pullCompletions()

    expect(pulled()?.rows.map(row => row.slug)).toEqual([ROW.slug])
  })
})

describe("markFinished and unmarkFinished", () => {
  it("sends the slug as the whole body, and nothing else", async () => {
    const asked = vi.fn(async () => responds({ completions: [] }))
    vi.stubGlobal("fetch", asked)
    const { markFinished } = await freshSync()

    await markFinished(ROW.slug)

    const [, init] = asked.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.method).toBe("POST")
    expect(JSON.parse(String(init.body))).toEqual({ slug: ROW.slug })
  })

  it("shows the mark before the server answers, flagged so it is never persisted", async () => {
    let answer: (response: Response) => void = () => {}
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(resolve => (answer = resolve))),
    )
    const { client, MutationObserver, markFinishedOptions, completionForSlug, pulled } = await freshSync()

    const done = new MutationObserver(client, markFinishedOptions).mutate(ROW.slug)
    await vi.waitFor(() => expect(completionForSlug(ROW.slug)).toBeDefined())
    expect(pulled()?.unconfirmed).toBe(true)

    answer(responds({ completions: [ROW, OTHER] }))
    await done

    expect(pulled()?.rows).toEqual([ROW, OTHER])
    expect(pulled()?.unconfirmed).toBeUndefined()
  })

  it("takes the mark back when the server refuses it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responds({ error: "storage unavailable" }, { ok: false, status: 503 })),
    )
    const { client, COMPLETIONS_KEY, MutationObserver, markFinishedOptions, completionForSlug } = await freshSync()
    client.setQueryData(COMPLETIONS_KEY, { reach: "ok", rows: [OTHER] })

    await expect(new MutationObserver(client, markFinishedOptions).mutate(ROW.slug)).rejects.toThrow("unreachable")

    expect(completionForSlug(ROW.slug)).toBeUndefined()
    expect(completionForSlug(OTHER.slug)).toEqual(OTHER)
  })

  it("shows nothing to a reader the last pull found signed out", async () => {
    let answer: (response: Response) => void = () => {}
    const fetch = vi.fn(() => new Promise<Response>(resolve => (answer = resolve)))
    vi.stubGlobal("fetch", fetch)
    const { client, COMPLETIONS_KEY, MutationObserver, markFinishedOptions, completionForSlug } = await freshSync()
    client.setQueryData(COMPLETIONS_KEY, { reach: "signed-out", rows: [] })

    const done = new MutationObserver(client, markFinishedOptions).mutate(ROW.slug)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(completionForSlug(ROW.slug)).toBeUndefined()

    answer(responds({ error: "unauthenticated" }, { ok: false, status: 401 }))
    await expect(done).rejects.toThrow("signed-out")
  })

  it("refuses without sending once this visit found nobody signed in", async () => {
    const fetch = vi.fn(async () => responds({ completions: [ROW] }))
    vi.stubGlobal("fetch", fetch)
    const { client, COMPLETIONS_KEY, MutationObserver, markFinishedOptions, completionForSlug } = await freshSync()
    client.setQueryData(["me"], null)
    client.setQueryData(COMPLETIONS_KEY, { reach: "signed-out", rows: [] })

    await expect(new MutationObserver(client, markFinishedOptions).mutate(ROW.slug)).rejects.toThrow("signed-out")

    expect(fetch).not.toHaveBeenCalled()
    expect(completionForSlug(ROW.slug)).toBeUndefined()
  })

  it("puts an unmarked row back when the server could not be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline")
      }),
    )
    const { client, COMPLETIONS_KEY, MutationObserver, unmarkFinishedOptions, completionForSlug } = await freshSync()
    client.setQueryData(COMPLETIONS_KEY, { reach: "ok", rows: [ROW] })

    await expect(new MutationObserver(client, unmarkFinishedOptions).mutate(ROW.slug)).rejects.toThrow()

    expect(completionForSlug(ROW.slug)).toEqual(ROW)
  })

  it("never counts a write as a pull", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responds({ completions: [ROW] })),
    )
    const { client, MutationObserver, markFinishedOptions, completionsView } = await freshSync()

    await new MutationObserver(client, markFinishedOptions).mutate(ROW.slug)

    expect(completionsView().reach).toBeNull()
  })
})
