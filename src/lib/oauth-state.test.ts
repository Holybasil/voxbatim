import { afterEach, describe, expect, it, vi } from "vitest"

import {
  OAUTH_COOKIE_PATH,
  OAUTH_MAX_AGE_SECONDS,
  type OAuthState,
  callbackFailureOf,
  oauthCookieOptions,
  readReturnState,
  signOAuthState,
  signReturnState,
  verifyOAuthState,
} from "./oauth-state"
import { signToken } from "./signed-token"

const SECRET = "0123456789abcdef0123456789abcdef0123456789ab"
const NOW = 1_800_000_000_000
const VALUE: OAuthState = {
  state: "s",
  nonce: "n",
  verifier: "v",
  from: "/podcasts/x?sentence=Hello%20there.",
}

describe("signOAuthState / verifyOAuthState", () => {
  it("round-trips and keeps the return path with its sentence", () => {
    expect(verifyOAuthState(SECRET, signOAuthState(SECRET, VALUE, NOW), NOW)).toEqual(VALUE)
  })

  it("expires after ten minutes", () => {
    const token = signOAuthState(SECRET, VALUE, NOW)
    const end = NOW + OAUTH_MAX_AGE_SECONDS * 1000
    expect(verifyOAuthState(SECRET, token, end - 1)).not.toBeNull()
    expect(verifyOAuthState(SECRET, token, end)).toBeNull()
  })

  it("rejects a missing cookie and a session token", () => {
    expect(verifyOAuthState(SECRET, undefined, NOW)).toBeNull()
    expect(verifyOAuthState(SECRET, signToken(SECRET, { typ: "session", exp: NOW + 1000, ...VALUE }), NOW)).toBeNull()
  })

  it("rejects a token missing any of state, nonce or verifier", () => {
    for (const broken of [
      { ...VALUE, state: "" },
      { ...VALUE, nonce: 1 },
      { ...VALUE, verifier: undefined },
    ]) {
      const token = signToken(SECRET, { typ: "oauth", exp: NOW + 1000, ...broken })
      expect(verifyOAuthState(SECRET, token, NOW)).toBeNull()
    }
  })

  it("sends a return path that leaves the site home instead", () => {
    const token = signToken(SECRET, { typ: "oauth", exp: NOW + 1000, ...VALUE, from: "https://evil.example/" })
    expect(verifyOAuthState(SECRET, token, NOW)?.from).toBe("/")
  })
})

describe("signReturnState / readReturnState", () => {
  const FROM = "/podcasts/x?sentence=Hello%20there."
  const LIMIT = OAUTH_MAX_AGE_SECONDS * 1000

  it("carries the return path with its sentence, readable without the cookie", () => {
    expect(readReturnState(SECRET, signReturnState(SECRET, "r", FROM, NOW), NOW)).toEqual({
      from: FROM,
      expired: false,
    })
  })

  it("is expired once the sign-in has been open as long as the cookie lives", () => {
    const token = signReturnState(SECRET, "r", FROM, NOW)
    expect(readReturnState(SECRET, token, NOW + LIMIT - 1)?.expired).toBe(false)
    expect(readReturnState(SECRET, token, NOW + LIMIT)).toEqual({ from: FROM, expired: true })
    expect(readReturnState(SECRET, token, NOW + 24 * 60 * 60 * 1000)?.expired).toBe(true)
  })

  it("differs on every sign-in even for the same page", () => {
    expect(signReturnState(SECRET, "a", FROM, NOW)).not.toBe(signReturnState(SECRET, "b", FROM, NOW))
  })

  it("rejects a state it did not sign, a missing one and an oauth cookie", () => {
    expect(readReturnState(SECRET, "abc", NOW)).toBeNull()
    expect(readReturnState(SECRET, null, NOW)).toBeNull()
    expect(
      readReturnState("another-secret-another-secret-another-secret", signReturnState(SECRET, "r", FROM, NOW), NOW),
    ).toBeNull()
    expect(readReturnState(SECRET, signOAuthState(SECRET, VALUE, NOW), NOW)).toBeNull()
  })

  it("sends a return path that leaves the site home instead", () => {
    expect(readReturnState(SECRET, signReturnState(SECRET, "r", "https://evil.example/", NOW), NOW)?.from).toBe("/")
  })
})

describe("callbackFailureOf", () => {
  it("is null when Google sent no error", () => {
    expect(callbackFailureOf(new URLSearchParams("code=abc&state=s"))).toBeNull()
  })

  it("maps access_denied to cancelled", () => {
    expect(callbackFailureOf(new URLSearchParams("error=access_denied&state=s"))).toBe("cancelled")
  })

  it("maps every other error to failed", () => {
    expect(callbackFailureOf(new URLSearchParams("error=server_error&state=x"))).toBe("failed")
    expect(callbackFailureOf(new URLSearchParams("error="))).toBe("failed")
  })
})

describe("oauthCookieOptions", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("is httpOnly, Lax, scoped to the Google routes and short-lived", () => {
    expect(oauthCookieOptions()).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: OAUTH_COOKIE_PATH,
      maxAge: OAUTH_MAX_AGE_SECONDS,
    })
  })

  it("drops Secure in development only", () => {
    vi.stubEnv("NODE_ENV", "development")
    expect(oauthCookieOptions().secure).toBe(false)
  })
})
