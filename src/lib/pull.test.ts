import { describe, expect, it } from "vitest"

import { shouldPersistQuery } from "./account-keys"
import { isConfirmedPull, rowsIn, viewOf } from "./pull"
import { VISIT_START } from "./query-client"
import { isUnit } from "./units-store"

const ROW = { slug: "why-having-hobbies" }
const BEFORE = VISIT_START - 60_000
const NOW = VISIT_START + 1

const state = (overrides: Partial<Parameters<typeof viewOf>[0] & object>) => ({
  dataUpdatedAt: 0,
  error: null,
  errorUpdatedAt: 0,
  ...overrides,
})

describe("viewOf", () => {
  it("says nothing before anything is known", () => {
    expect(viewOf(undefined)).toEqual({ rows: [], reach: null, cached: false, settled: false })
  })

  it("shows rows from an earlier visit as cached, never as an answer", () => {
    const view = viewOf(state({ data: { reach: "ok", rows: [ROW] }, dataUpdatedAt: BEFORE }))

    expect(view).toMatchObject({ rows: [ROW], reach: null, cached: true, settled: true })
  })

  it("takes this visit's answer as the reach", () => {
    expect(viewOf(state({ data: { reach: "signed-out", rows: [] }, dataUpdatedAt: NOW })).reach).toBe("signed-out")
  })

  it("reports a failure after the rows it kept", () => {
    const view = viewOf(
      state({ data: { reach: "ok", rows: [ROW] }, dataUpdatedAt: BEFORE, error: new Error("x"), errorUpdatedAt: NOW }),
    )

    expect(view).toMatchObject({ rows: [ROW], reach: "unreachable", cached: true })
  })

  it("counts a failure with nothing cached as settled", () => {
    expect(viewOf(state({ error: new Error("x"), errorUpdatedAt: NOW })).settled).toBe(true)
  })
})

describe("shouldPersistQuery", () => {
  const query = (key: string, data: unknown, status: "success" | "error" | "pending" = "success") =>
    ({ queryKey: [key], state: { status, data } }) as unknown as Parameters<typeof shouldPersistQuery>[0]

  it("keeps the account pulls when the server confirmed them", () => {
    for (const key of ["progress", "completions"]) {
      expect(shouldPersistQuery(query(key, { reach: "ok", rows: [ROW] }))).toBe(true)
    }
  })

  it("never keeps saved expressions", () => {
    expect(shouldPersistQuery(query("units", { reach: "ok", rows: [ROW] }))).toBe(false)
  })

  it("keeps nothing for a signed-out reader, so the previous reader's rows are gone", () => {
    expect(shouldPersistQuery(query("completions", { reach: "signed-out", rows: [] }))).toBe(false)
  })

  it("keeps nothing the server has not confirmed yet", () => {
    expect(shouldPersistQuery(query("completions", { reach: "ok", rows: [ROW], unconfirmed: true }))).toBe(false)
    expect(isConfirmedPull({ reach: "ok", rows: [] })).toBe(true)
  })

  it("keeps who is signed in, but never that nobody is", () => {
    expect(shouldPersistQuery(query("me", { sub: "111", email: "", name: "", picture: "" }))).toBe(true)
    expect(shouldPersistQuery(query("me", null))).toBe(false)
  })
})

describe("rowsIn", () => {
  it("never throws on a malformed answer and keeps only the rows the guard accepts", () => {
    for (const answer of [null, undefined, "units", 4, [], {}, { units: null }, { units: "x" }, { units: {} }]) {
      expect(rowsIn(answer, "units", isUnit)).toEqual([])
    }
    const unit = {
      id: "u1",
      kind: "selection",
      slug: "ep",
      sentenceText: "He took it off.",
      selectedText: "took it off",
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: "2026-11-24T00:00:00.000Z",
      contentSource: "",
      contentUpdatedAt: "2026-11-24T00:00:00.000Z",
      senseNo: 0,
      sensePending: false,
      enrich: null,
    }
    expect(rowsIn({ units: [null, 1, "x", {}, { id: "u2" }, unit] }, "units", isUnit)).toEqual([unit])
  })
})
