/**
 * What can be tested here, and what cannot.
 *
 * `requireUser` reads the cookie through `next/headers`, which throws outside a request scope, so it
 * cannot be driven from vitest — that route is verified by hand with `curl`. The Origin check is the
 * half that does not touch the request store, and it is also the half with the interesting cases:
 * it is the second lock against a cross-site write, and getting it wrong in either direction is
 * quiet. Too strict and `curl` verification stops working, which looks like a broken API. Too loose
 * and the lock is not there, which looks like nothing at all.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

import { readAuthConfig } from "./auth-config"
import { authorize, isSameOrigin, refuseForeignOrigin, unavailable } from "./require-user"

const HOST = "voxbatim.example"

const write = (headers: Record<string, string> = {}, method = "POST") =>
  new Request(`https://${HOST}/api/units`, { method, headers })

describe("isSameOrigin", () => {
  it("accepts an Origin whose host matches", () => {
    expect(isSameOrigin(`https://${HOST}`, HOST)).toBe(true)
  })

  it("accepts a matching host on a non-default port", () => {
    expect(isSameOrigin("http://localhost:3000", "localhost:3000")).toBe(true)
  })

  it("rejects another site", () => {
    expect(isSameOrigin("https://evil.example", HOST)).toBe(false)
  })

  // The prefix and suffix tricks a naive `startsWith` or `includes` would wave through.
  it.each([
    "https://voxbatim.example.evil.example",
    "https://evil-voxbatim.example",
    "https://evil.example/voxbatim.example",
  ])("rejects %s, which merely contains the host", origin => {
    expect(isSameOrigin(origin, HOST)).toBe(false)
  })

  it("rejects a port mismatch on the same hostname", () => {
    expect(isSameOrigin("http://localhost:4000", "localhost:3000")).toBe(false)
  })

  /*
   * Allowed on purpose: every current browser sends Origin on a cross-site POST, so its absence
   * means the request came from something that is not a page — which is how curl reaches this API.
   * SameSite=Lax is what stops the browser case.
   */
  it("allows a request with no Origin at all", () => {
    expect(isSameOrigin(null, HOST)).toBe(true)
  })

  it("rejects a present but unparseable Origin", () => {
    expect(isSameOrigin("not a url", HOST)).toBe(false)
    expect(isSameOrigin("null", HOST)).toBe(false)
  })

  it("rejects when the host header is missing but an Origin claims one", () => {
    expect(isSameOrigin(`https://${HOST}`, null)).toBe(false)
  })
})

describe("refuseForeignOrigin", () => {
  it("refuses a foreign write with 403", () => {
    const refusal = refuseForeignOrigin(write({ origin: "https://evil.example", host: HOST }))
    expect(refusal?.status).toBe(403)
  })

  it("lets a same-origin write through", () => {
    expect(refuseForeignOrigin(write({ origin: `https://${HOST}`, host: HOST }))).toBeNull()
  })

  it.each(["POST", "DELETE", "PUT", "PATCH"])("treats %s as a write", method => {
    expect(refuseForeignOrigin(write({ origin: "https://evil.example", host: HOST }, method))?.status).toBe(403)
  })

  /*
   * Reads are exempt because SameSite=Lax sends the cookie on top-level navigation by design, and a
   * GET here changes nothing. Refusing them would break following a link into the app.
   */
  it.each(["GET", "HEAD"])("exempts %s", method => {
    expect(refuseForeignOrigin(write({ origin: "https://evil.example", host: HOST }, method))).toBeNull()
  })
})

describe("authorize", () => {
  const config = readAuthConfig({ AUTH_ALLOWED_EMAILS: "me@example.com,friend@example.com" })
  const me = { sub: "111", email: "me@example.com", name: "Me", picture: "", account: "111" }
  const friend = { sub: "222", email: "Friend@example.com", name: "Friend", picture: "", account: "222" }

  it("uses the account id as the user id", () => {
    expect(authorize(config, me)).toEqual({ ...me, userId: "111" })
  })

  it("falls back to the Google sub, which is what its account id is, when the account is not known yet", () => {
    expect(authorize(config, { ...me, account: null })).toMatchObject({ userId: "111" })
  })

  it("lets every listed account in, whatever the case of its address", () => {
    expect(authorize(config, friend)).toMatchObject({ userId: "222" })
  })

  it("refuses a valid cookie whose address was taken off the list", () => {
    expect(authorize(config, { ...friend, email: "gone@example.com" })).toBeNull()
  })

  it("refuses no session", () => {
    expect(authorize(config, null)).toBeNull()
  })
})

describe("unavailable", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {})

  it("answers a paused database with 503 and the day it comes back", async () => {
    quiet()
    vi.useFakeTimers({ now: Date.parse("2026-12-23T10:00:00Z") })
    const paused = new Error("Server error (HTTP status 402): Your project has exceeded the data transfer quota.")

    const response = await unavailable("units", paused)

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: "paused", until: "2027-01-01" })
  })

  it("answers any other failure as storage unavailable", async () => {
    quiet()
    for (const error of [new Error("Server error (HTTP status 500): internal"), new TypeError("fetch failed"), null]) {
      const response = await unavailable("units", error)

      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ error: "storage unavailable" })
    }
  })
})
