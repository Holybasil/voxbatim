import { describe, expect, it } from "vitest"

import {
  DEVELOPMENT_ORIGIN,
  LOCAL_PRODUCTION_ORIGIN,
  PRODUCTION_ORIGIN,
  googleCallbackUrl,
  identityFromClaims,
  isAllowedEmail,
  readAuthConfig,
} from "./auth-config"

describe("readAuthConfig", () => {
  it("splits, trims and lower-cases the sign-in list", () => {
    const config = readAuthConfig({ AUTH_ALLOWED_EMAILS: " Me@Example.com ,, other@example.com ," })
    expect(config.allowedEmails).toEqual(["me@example.com", "other@example.com"])
  })

  it("treats missing variables as empty", () => {
    expect(readAuthConfig({})).toEqual({ clientId: "", clientSecret: "", allowedEmails: [] })
  })
})

describe("isAllowedEmail", () => {
  const config = readAuthConfig({ AUTH_ALLOWED_EMAILS: "me@example.com" })

  it("matches regardless of case and surrounding spaces", () => {
    expect(isAllowedEmail(config, " ME@example.com ")).toBe(true)
  })

  it("refuses an address not on the list", () => {
    expect(isAllowedEmail(config, "someone@example.com")).toBe(false)
  })

  it("refuses an empty address even when the list is empty", () => {
    expect(isAllowedEmail(readAuthConfig({}), "")).toBe(false)
    expect(isAllowedEmail(config, "  ")).toBe(false)
  })
})

describe("googleCallbackUrl", () => {
  it("uses localhost:3001 in development and the production origin otherwise", () => {
    expect(googleCallbackUrl("development")).toBe(`${DEVELOPMENT_ORIGIN}/api/auth/google/callback`)
    expect(googleCallbackUrl("production")).toBe(`${PRODUCTION_ORIGIN}/api/auth/google/callback`)
    expect(googleCallbackUrl("test")).toBe(`${PRODUCTION_ORIGIN}/api/auth/google/callback`)
  })

  it("lets exactly localhost:3000 through for a local production build, never on Vercel", () => {
    const local = `${LOCAL_PRODUCTION_ORIGIN}/api/auth/google/callback`
    const production = `${PRODUCTION_ORIGIN}/api/auth/google/callback`
    expect(googleCallbackUrl("production", "http://localhost:3000", false)).toBe(local)
    expect(googleCallbackUrl("production", "http://localhost:3000", true)).toBe(production)
    expect(googleCallbackUrl("production", "http://localhost:3002", false)).toBe(production)
    expect(googleCallbackUrl("production", "http://127.0.0.1:3000", false)).toBe(production)
    expect(googleCallbackUrl("production", "https://evil.example", false)).toBe(production)
    expect(googleCallbackUrl("production", undefined, false)).toBe(production)
  })
})

describe("identityFromClaims", () => {
  const claims = { sub: "111", email: "me@example.com", email_verified: true, name: "Me", picture: "https://x/p" }

  it("reads the identity from verified claims", () => {
    expect(identityFromClaims(claims)).toEqual({
      sub: "111",
      email: "me@example.com",
      name: "Me",
      picture: "https://x/p",
    })
  })

  it("refuses an unverified email", () => {
    expect(identityFromClaims({ ...claims, email_verified: false })).toBeNull()
    expect(identityFromClaims({ ...claims, email_verified: "true" })).toBeNull()
  })

  it("refuses claims without a sub or an email", () => {
    expect(identityFromClaims({ ...claims, sub: "" })).toBeNull()
    expect(identityFromClaims({ ...claims, email: undefined })).toBeNull()
    expect(identityFromClaims(undefined)).toBeNull()
  })

  it("leaves a missing name or picture empty", () => {
    expect(identityFromClaims({ sub: "111", email: "me@example.com", email_verified: true })).toEqual({
      sub: "111",
      email: "me@example.com",
      name: "",
      picture: "",
    })
  })
})
