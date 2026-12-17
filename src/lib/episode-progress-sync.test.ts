import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * The in-flight guard, which is the only part of this module worth testing in isolation.
 *
 * Everything else here is a thin wrapper over `fetch` whose failure modes are all "do nothing", and
 * the store half is exercised through the components. What deserves a test is the coalescing: it is
 * invisible when it works, it degrades into one request per rendered card when it breaks, and the
 * symptom lands on the server rather than in the page.
 */

/**
 * Every test loads a fresh copy. The browser's query client is module state on purpose — one pull
 * per page, not per component — so without this a test would inherit whatever the previous one left
 * behind. `window` is stubbed so the client is the browser's single one, not a fresh one per call.
 */
const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

const freshSync = async (localStorage = memoryStorage()) => {
  vi.resetModules()
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, localStorage })
  return import("./episode-progress-sync")
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Enough of a Response for the two things `pullProgress` reads off one. */
const responds = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response

const ROW = {
  slug: "why-having-hobbies",
  positionSeconds: 120,
  durationSeconds: 2243,
  updatedAt: "2026-08-01T00:00:00.000Z",
}

describe("pullProgress", () => {
  it("asks once when several cards mount in the same commit", async () => {
    const asked = vi.fn(async () => responds({ progress: [] }))
    vi.stubGlobal("fetch", asked)
    const { pullProgress } = await freshSync()

    await Promise.all([pullProgress(), pullProgress(), pullProgress(), pullProgress(), pullProgress()])

    expect(asked).toHaveBeenCalledTimes(1)
  })

  it("gives every concurrent caller the same loaded state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responds({ progress: [ROW] })),
    )
    const { pullProgress, progressFor, hasLoadedProgress } = await freshSync()

    await Promise.all([pullProgress(), pullProgress(), pullProgress()])

    expect(hasLoadedProgress()).toBe(true)
    expect(progressFor(ROW.slug)?.positionSeconds).toBe(120)
  })

  // The guard is not a latch: signing in has to be able to re-read.
  it("asks again once the first pull has settled", async () => {
    const asked = vi.fn(async () => responds({ progress: [] }))
    vi.stubGlobal("fetch", asked)
    const { pullProgress } = await freshSync()

    await pullProgress()
    await pullProgress()

    expect(asked).toHaveBeenCalledTimes(2)
  })

  it("releases the guard after a failed request, so a later pull can still run", async () => {
    const asked = vi.fn(async () => {
      throw new Error("offline")
    })
    vi.stubGlobal("fetch", asked)
    const { pullProgress, hasLoadedProgress } = await freshSync()

    await Promise.all([pullProgress(), pullProgress()])
    expect(asked).toHaveBeenCalledTimes(1)
    // `loaded` answers "has anything asked yet", not "did it work" — a card waiting on the former
    // would otherwise spin forever for a signed-out reader.
    expect(hasLoadedProgress()).toBe(true)

    await pullProgress()
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it("does not roll back a write that landed while it was in flight", async () => {
    /*
     * The reason `mergePulledProgress` exists, driven through the wiring rather than the pure
     * function: a mount starts the pull, playback commits a newer position optimistically, and the
     * pull then returns the server's older copy. Replacing wholesale would rewind the playhead for
     * up to fifteen seconds — long enough to watch it happen.
     */
    let release: (value: Response) => void = () => {}
    const pending = new Promise<Response>(resolve => {
      release = resolve
    })
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST" ? Promise.resolve({} as Response) : pending,
      ),
    )

    const { pullProgress, saveProgress, progressFor } = await freshSync()

    const pull = pullProgress()
    await saveProgress({ slug: ROW.slug, positionSeconds: 900, durationSeconds: 2243 })

    release(responds({ progress: [ROW] }))
    await pull

    expect(progressFor(ROW.slug)?.positionSeconds).toBe(900)
  })

  it("still adopts the server's answer for episodes it did not write", async () => {
    // Only the slug this tab wrote is protected; everything else is the server's to state.
    const other = { ...ROW, slug: "another-episode", positionSeconds: 45 }
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST" ? ({} as Response) : responds({ progress: [ROW, other] }),
      ),
    )

    const { pullProgress, saveProgress, progressFor } = await freshSync()

    const pull = pullProgress()
    await saveProgress({ slug: ROW.slug, positionSeconds: 900, durationSeconds: 2243 })
    await pull

    expect(progressFor(ROW.slug)?.positionSeconds).toBe(900)
    expect(progressFor(other.slug)?.positionSeconds).toBe(45)
  })

  it("keeps a position written while its POST had not returned when the next pull starts", async () => {
    let landed: (value: Response) => void = () => {}
    const post = new Promise<Response>(resolve => {
      landed = resolve
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST" ? post : responds({ progress: [ROW] }),
      ),
    )

    const { pullProgress, saveProgress, progressFor } = await freshSync()

    const write = saveProgress({ slug: ROW.slug, positionSeconds: 0, durationSeconds: 2243 })
    await pullProgress()

    expect(progressFor(ROW.slug)?.positionSeconds).toBe(0)
    landed({} as Response)
    await write
  })

  it("adopts the server's answer again once that POST has returned", async () => {
    let served = ROW
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST" ? ({} as Response) : responds({ progress: [served] }),
      ),
    )

    const { pullProgress, saveProgress, progressFor } = await freshSync()

    await saveProgress({ slug: ROW.slug, positionSeconds: 0, durationSeconds: 2243 })
    served = { ...ROW, positionSeconds: 600, updatedAt: "2026-08-02T00:00:00.000Z" }
    await pullProgress()

    expect(progressFor(ROW.slug)?.positionSeconds).toBe(600)
  })

  it("keeps what it had when a request fails", async () => {
    const asked = vi
      .fn()
      .mockImplementationOnce(async () => responds({ progress: [ROW] }))
      .mockImplementationOnce(async () => {
        throw new Error("offline")
      })
    vi.stubGlobal("fetch", asked)
    const { pullProgress, progressFor } = await freshSync()

    await pullProgress()
    await pullProgress()

    expect(progressFor(ROW.slug)?.positionSeconds).toBe(120)
  })
})

describe("markUnplayed", () => {
  const postedBody = (asked: ReturnType<typeof vi.fn>) => {
    const post = asked.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    return JSON.parse(String((post?.[1] as RequestInit | undefined)?.body))
  }

  it("writes position 0 with the duration the player stored", async () => {
    const asked = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? ({} as Response) : responds({ progress: [{ ...ROW, durationSeconds: 2250 }] }),
    )
    vi.stubGlobal("fetch", asked)
    const { pullProgress, markUnplayed, progressFor } = await freshSync()

    await pullProgress()
    await markUnplayed(ROW.slug, 2243)

    expect(progressFor(ROW.slug)?.positionSeconds).toBe(0)
    expect(postedBody(asked)).toEqual({ slug: ROW.slug, positionSeconds: 0, durationSeconds: 2250 })
  })

  it("falls back to the list's duration when nothing is stored", async () => {
    const asked = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? ({} as Response) : responds({ progress: [] }),
    )
    vi.stubGlobal("fetch", asked)
    const { markUnplayed } = await freshSync()

    await markUnplayed(ROW.slug, 2243)

    expect(postedBody(asked)).toEqual({ slug: ROW.slug, positionSeconds: 0, durationSeconds: 2243 })
  })

  it("still reads as unplayed after a reload whose pull beat the write to the server", async () => {
    const storage = memoryStorage()
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST" ? new Promise<Response>(() => {}) : Promise.resolve(responds({ progress: [ROW] })),
      ),
    )
    const before = await freshSync(storage)
    void before.markUnplayed(ROW.slug, 2243)

    const after = await freshSync(storage)
    await after.pullProgress()

    expect(after.progressFor(ROW.slug)?.positionSeconds).toBe(0)
  })

  it("lets a position written after the put-back stand after a reload", async () => {
    const storage = memoryStorage()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST" ? ({} as Response) : responds({ progress: [{ ...ROW, positionSeconds: 300 }] }),
      ),
    )
    const before = await freshSync(storage)
    await before.markUnplayed(ROW.slug, 2243)
    await before.saveProgress({ slug: ROW.slug, positionSeconds: 300, durationSeconds: 2243 })

    const after = await freshSync(storage)
    await after.pullProgress()

    expect(after.progressFor(ROW.slug)?.positionSeconds).toBe(300)
  })

  it("forgets every put-back with the account cache", async () => {
    const storage = memoryStorage()
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST" ? new Promise<Response>(() => {}) : Promise.resolve(responds({ progress: [ROW] })),
      ),
    )
    const before = await freshSync(storage)
    void before.markUnplayed(ROW.slug, 2243)
    before.forgetPutBacks()

    const after = await freshSync(storage)
    await after.pullProgress()

    expect(storage.getItem("voxbatim:put-backs")).toBeNull()
    expect(after.progressFor(ROW.slug)?.positionSeconds).toBe(120)
  })

  it("reads a restored cache that predates the put-back as unplayed", async () => {
    const storage = memoryStorage()
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    )
    const before = await freshSync(storage)
    void before.markUnplayed(ROW.slug, 2243)

    const after = await freshSync(storage)
    const persisted = {
      clientState: {
        mutations: [],
        queries: [{ queryKey: ["progress"], state: { data: { reach: "ok", rows: [ROW] } } }],
      },
    }
    const restored = after.restorePutBacks(persisted)

    expect(restored.clientState.queries[0].state.data).toEqual({ reach: "ok", rows: [{ ...ROW, positionSeconds: 0 }] })
  })
})

describe("a reader this visit found signed out", () => {
  it("sends no position and no pull, and still counts as answered", async () => {
    const asked = vi.fn(async () => responds({ progress: [ROW] }))
    vi.stubGlobal("fetch", asked)
    const sync = await freshSync()
    const { getQueryClient } = await import("./query-client")
    getQueryClient().setQueryData(["me"], null)

    await sync.pullProgress()
    await sync.saveProgress({ slug: ROW.slug, positionSeconds: 900, durationSeconds: 2243 })

    expect(asked).not.toHaveBeenCalled()
    expect(sync.hasLoadedProgress()).toBe(true)
    expect(sync.progressView().reach).toBe("signed-out")
  })
})
