import { describe, expect, it } from "vitest"

import { safeReturnPath } from "./return-path"
import { signInHref } from "./sign-in-href"

const fromOf = (href: string) => new URL(href, "http://x.invalid").searchParams.get("from")

describe("signInHref", () => {
  it("starts the Google sign-in and carries the page with its sentence back", () => {
    const href = signInHref("/podcasts/x?sentence=Hello%20there.")
    expect(href.startsWith("/api/auth/google?from=")).toBe(true)
    expect(safeReturnPath(fromOf(href))).toBe("/podcasts/x?sentence=Hello%20there.")
  })

  it("sends a return path that leaves the site home", () => {
    expect(fromOf(signInHref("https://evil.example/"))).toBe("/")
    expect(fromOf(signInHref(null))).toBe("/")
  })
})
