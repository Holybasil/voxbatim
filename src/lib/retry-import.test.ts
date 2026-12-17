import { describe, expect, it, vi } from "vitest"

import { loadWithRetry, pageOf, safeToReload } from "./retry-import"

describe("safeToReload", () => {
  const calm = { page: "/", unsavedNote: false, mentorOpen: false }

  it("reloads a list page with nothing to lose", () => {
    expect(safeToReload(calm)).toBe(true)
  })

  it("waits on an episode page, an unsaved note or an open mentor panel", () => {
    expect(safeToReload({ ...calm, page: "/podcasts/some-episode" })).toBe(false)
    expect(safeToReload({ ...calm, unsavedNote: true })).toBe(false)
    expect(safeToReload({ ...calm, mentorOpen: true })).toBe(false)
  })
})

describe("pageOf", () => {
  it("treats every Records day, week and tab as one page", () => {
    expect(pageOf("/records")).toBe("/records")
    expect(pageOf("/records/2026-11-30/summary")).toBe(pageOf("/records/week/2026-11-23/saved"))
  })

  it("keeps other paths apart", () => {
    expect(pageOf("/podcasts/a")).not.toBe(pageOf("/podcasts/b"))
    expect(pageOf("/recordsx")).toBe("/recordsx")
  })
})

const failing = (outcomes: readonly (string | Error)[]) => {
  let call = 0
  return vi.fn(() => {
    const outcome = outcomes[Math.min(call, outcomes.length - 1)]
    call += 1
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome)
  })
}

const depsWith = (online: readonly boolean[]) => {
  let check = 0
  return {
    checkNetwork: vi.fn(() => Promise.resolve(online[Math.min(check++, online.length - 1)])),
    wait: vi.fn(() => Promise.resolve()),
    wantReload: vi.fn(),
  }
}

describe("loadWithRetry", () => {
  it("returns the first load without checking the network", async () => {
    const load = failing(["ok"])
    const deps = depsWith([true])
    await expect(loadWithRetry(load, deps)).resolves.toBe("ok")
    expect(load).toHaveBeenCalledTimes(1)
    expect(deps.checkNetwork).not.toHaveBeenCalled()
    expect(deps.wantReload).not.toHaveBeenCalled()
  })

  it("waits and loads again after one failure while online", async () => {
    const load = failing([new Error("chunk"), "ok"])
    const deps = depsWith([true])
    await expect(loadWithRetry(load, deps)).resolves.toBe("ok")
    expect(load).toHaveBeenCalledTimes(2)
    expect(deps.wait).toHaveBeenCalledTimes(1)
    expect(deps.wantReload).not.toHaveBeenCalled()
  })

  it("asks for one reload after two failures while online and keeps retrying", async () => {
    const chunk = new Error("chunk")
    const load = failing([chunk, chunk, chunk, chunk, "ok"])
    const deps = depsWith([true])
    await expect(loadWithRetry(load, deps)).resolves.toBe("ok")
    expect(load).toHaveBeenCalledTimes(5)
    expect(deps.wantReload).toHaveBeenCalledTimes(1)
  })

  it("does not count a failure while the network check fails", async () => {
    const chunk = new Error("chunk")
    const load = failing([chunk, chunk, chunk, "ok"])
    const deps = depsWith([false, false, true])
    await expect(loadWithRetry(load, deps)).resolves.toBe("ok")
    expect(deps.checkNetwork).toHaveBeenCalledTimes(3)
    expect(deps.wantReload).not.toHaveBeenCalled()
  })
})
