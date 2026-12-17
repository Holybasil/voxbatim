import { describe, expect, it } from "vitest"

import { encodeSignInReturn, parseSignInReturn } from "./sign-in-failure"

describe("sign-in return cookie", () => {
  it("keeps each reason and the page with its sentence", () => {
    const from = "/podcasts/x?sentence=Hello%20there.&n=1&resume=1"
    for (const reason of ["not-allowed", "cancelled", "failed", "expired", "lan-no-account"] as const) {
      expect(parseSignInReturn(encodeSignInReturn(reason, from))).toEqual({ reason, from })
    }
  })

  it("sends an off-site return path home", () => {
    expect(parseSignInReturn("reason=failed&from=https%3A%2F%2Fevil.example%2F")).toEqual({
      reason: "failed",
      from: "/",
    })
    expect(parseSignInReturn("reason=failed&from=%2F%2Fevil.example")).toEqual({ reason: "failed", from: "/" })
  })

  it("ignores an unknown reason or a value that is not one", () => {
    expect(parseSignInReturn("reason=boom&from=%2F")).toBeNull()
    expect(parseSignInReturn("garbage")).toBeNull()
    expect(parseSignInReturn("")).toBeNull()
    expect(parseSignInReturn(undefined)).toBeNull()
  })
})
