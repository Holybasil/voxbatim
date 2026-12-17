import { afterEach, describe, expect, it, vi } from "vitest"

import type { Identity } from "./auth-config"
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  lanSignedOutCookieOptions,
  sessionCookieOptions,
  sessionExpiryFrom,
  signSession,
  verifySession,
} from "./session"
import { signToken } from "./signed-token"

const SECRET = "0123456789abcdef0123456789abcdef0123456789ab"
const NOW = 1_800_000_000_000
const EXPIRES = NOW + 1_000_000
const USER: Identity = { sub: "111", email: "me@example.com", name: "Me", picture: "https://x/p" }
const TWIN_TOKEN =
  "eyJ0eXAiOiJzZXNzaW9uIiwidiI6Miwic3ViIjoiMTExIiwiZW1haWwiOiJtZUBleGFtcGxlLmNvbSIsIm5hbWUiOiJNZSIsInBpY3R1cmUiOiJodHRwczovL3gvcCIsImV4cCI6MTgwMDAwMTAwMDAwMH0.Mi-Cq7NbrIULtaKiHFR14TTVS2-Vlj8y_MlL0ft-NMM"

describe("signSession / verifySession", () => {
  it("round-trips the user", () => {
    expect(verifySession(SECRET, signSession(SECRET, USER, EXPIRES), NOW)).toEqual({ ...USER, account: null })
  })

  it("carries the account id once it is known", () => {
    const signed = signSession(SECRET, { ...USER, account: "acc-1" }, EXPIRES)
    expect(verifySession(SECRET, signed, NOW)).toEqual({ ...USER, account: "acc-1" })
  })

  it("rejects an OAuth token signed with the same secret", () => {
    expect(verifySession(SECRET, signToken(SECRET, { typ: "oauth", v: 2, ...USER, exp: EXPIRES }), NOW)).toBeNull()
  })

  it("rejects a session of another version or with a field missing", () => {
    for (const claims of [
      { v: 1, ...USER },
      { v: 2, ...USER, sub: "" },
      { v: 2, ...USER, email: undefined },
      { v: 2, ...USER, name: 3 },
      { v: 2, ...USER, picture: null },
    ]) {
      expect(verifySession(SECRET, signToken(SECRET, { typ: "session", ...claims, exp: EXPIRES }), NOW)).toBeNull()
    }
  })

  it("rejects a missing cookie without throwing", () => {
    expect(verifySession(SECRET, undefined, NOW)).toBeNull()
    expect(verifySession(SECRET, "", NOW)).toBeNull()
  })

  it("signs the same token as its twin in scripts/lib/test-session.mjs", () => {
    expect(signSession(SECRET, USER, EXPIRES)).toBe(TWIN_TOKEN)
    expect(verifySession(SECRET, TWIN_TOKEN, NOW)).toEqual({ ...USER, account: null })
  })
})

describe("the cookie contract", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("is httpOnly, Secure and SameSite=Lax with a one-year Max-Age", () => {
    expect(sessionCookieOptions()).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    })
    expect(SESSION_MAX_AGE_SECONDS).toBe(365 * 24 * 60 * 60)
  })

  it("drops Secure in development only", () => {
    vi.stubEnv("NODE_ENV", "development")
    expect(sessionCookieOptions().secure).toBe(false)
  })

  it.each(["production", "test", undefined])("keeps Secure when NODE_ENV is %s", value => {
    vi.stubEnv("NODE_ENV", value)
    expect(sessionCookieOptions().secure).toBe(true)
  })

  it.each(["development", "production"])(
    "gives the LAN sign-out marker the same options when NODE_ENV is %s",
    value => {
      vi.stubEnv("NODE_ENV", value)
      expect(lanSignedOutCookieOptions()).toEqual(sessionCookieOptions())
      expect(lanSignedOutCookieOptions().maxAge).toBe(SESSION_MAX_AGE_SECONDS)
    },
  )

  it("slides the expiry a year from whatever instant it is handed", () => {
    expect(sessionExpiryFrom(NOW)).toBe(NOW + SESSION_MAX_AGE_SECONDS * 1000)
  })

  it("keeps the cookie's name", () => {
    expect(SESSION_COOKIE_NAME).toBe("voxbatim_session")
  })
})
