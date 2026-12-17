import { afterEach, describe, expect, it, vi } from "vitest"

import type { Unit } from "./units-store"

const freshSync = async () => {
  vi.resetModules()
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} })
  const sync = await import("./units-sync")
  const { getQueryClient } = await import("./query-client")
  const { MutationObserver } = await import("@tanstack/react-query")
  const { UNITS_KEY } = await import("./account-keys")
  const client = getQueryClient()
  const rows = () => client.getQueryData<{ reach: string; rows: Unit[] }>(UNITS_KEY)?.rows ?? []
  const reach = () => client.getQueryData<{ reach: string }>(UNITS_KEY)?.reach
  return { ...sync, client, MutationObserver, UNITS_KEY, rows, reach }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const responds = (body: unknown, { ok = true, status = 200 } = {}) =>
  ({ ok, status, json: async () => body }) as Response

const DRAFT = {
  slug: "why-having-hobbies",
  sentenceText: "Hello everybody.",
  selectedText: "everybody",
  sentenceZh: null,
}

const stored = (id: string): Unit => ({
  id,
  kind: "selection",
  slug: DRAFT.slug,
  selectedText: "everybody",
  sentenceText: DRAFT.sentenceText,
  sentenceZh: null,
  enrich: null,
  senseNo: 1,
  sensePending: false,
  contentSource: "",
  contentUpdatedAt: "2026-07-29T10:00:00.000Z",
  createdAt: "2026-11-10T00:00:00.000Z",
  updatedAt: "2026-11-10T00:00:00.000Z",
})

describe("saving", () => {
  it("shows the unit at once and adopts the server's row when it answers", async () => {
    let answer: (response: Response) => void = () => {}
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(resolve => (answer = resolve))),
    )
    const { client, MutationObserver, saveUnitOptions, isSavePending, rows } = await freshSync()

    const done = new MutationObserver(client, saveUnitOptions).mutate(DRAFT)
    await vi.waitFor(() => expect(rows()).toHaveLength(1))
    expect(isSavePending(DRAFT)).toBe(true)

    answer(responds({ units: [stored("from-another-device")] }))
    await done

    expect(rows().map(unit => unit.id)).toEqual(["from-another-device"])
    expect(isSavePending(DRAFT)).toBe(false)
  })

  it("never lets a pull that was already in flight take the save back", async () => {
    const gets: ((response: Response) => void)[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? Promise.resolve(responds({ units: [stored("s")] }))
          : new Promise<Response>(resolve => gets.push(resolve)),
      ),
    )
    const { client, MutationObserver, saveUnitOptions, pullUnits, rows } = await freshSync()

    const pulling = pullUnits()
    await vi.waitFor(() => expect(gets).toHaveLength(1))
    await new MutationObserver(client, saveUnitOptions).mutate(DRAFT)
    expect(rows().map(unit => unit.id)).toEqual(["s"])

    gets[0](responds({ units: [] }))
    await vi.waitFor(() => expect(gets).toHaveLength(2))
    expect(rows().map(unit => unit.id)).toEqual(["s"])

    gets[1](responds({ units: [stored("s")] }))
    expect(await pulling).toBe("ok")
    expect(rows().map(unit => unit.id)).toEqual(["s"])
  })

  it("takes the unit back when the server could not be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline")
      }),
    )
    const { client, MutationObserver, saveUnitOptions, rows } = await freshSync()

    await expect(new MutationObserver(client, saveUnitOptions).mutate(DRAFT)).rejects.toThrow("unreachable")

    expect(rows()).toEqual([])
  })

  it("learns that the reader is signed out from a 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responds({ error: "unauthenticated" }, { ok: false, status: 401 })),
    )
    const { client, MutationObserver, saveUnitOptions, rows, reach, authStateOf } = await freshSync()

    await expect(new MutationObserver(client, saveUnitOptions).mutate(DRAFT)).rejects.toThrow("signed-out")

    expect(rows()).toEqual([])
    expect(authStateOf(reach() ?? null)).toBe("signed-out")
  })
})

describe("removing", () => {
  it("puts the unit back when the server could not be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responds({}, { ok: false, status: 503 })),
    )
    const { client, UNITS_KEY, MutationObserver, removeUnitOptions, rows } = await freshSync()
    client.setQueryData(UNITS_KEY, { reach: "ok", rows: [stored("a")] })

    await expect(new MutationObserver(client, removeUnitOptions).mutate(stored("a"))).rejects.toThrow()

    expect(rows().map(unit => unit.id)).toEqual(["a"])
  })

  it("waits for an earlier save, so its DELETE never lands before the POST", async () => {
    const order: string[] = []
    let answerSave: (response: Response) => void = () => {}
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        order.push(String(init?.method))
        if (init?.method === "POST") return new Promise<Response>(resolve => (answerSave = resolve))
        return Promise.resolve(responds({}))
      }),
    )
    const { client, MutationObserver, saveUnitOptions, removeUnitOptions } = await freshSync()

    const saving = new MutationObserver(client, saveUnitOptions).mutate(DRAFT)
    const removing = new MutationObserver(client, removeUnitOptions).mutate(stored("a"))
    await vi.waitFor(() => expect(order).toEqual(["POST"]))

    answerSave(responds({ units: [stored("a")] }))
    await Promise.all([saving, removing])

    expect(order).toEqual(["POST", "DELETE"])
  })
})
