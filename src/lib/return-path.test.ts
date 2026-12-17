import { describe, expect, it } from "vitest"

import { safeReturnPath } from "./return-path"

describe("safeReturnPath", () => {
  it("keeps a path on this site, query and all", () => {
    expect(safeReturnPath("/podcasts/why-having-hobbies-is-so-important")).toBe(
      "/podcasts/why-having-hobbies-is-so-important",
    )
    expect(safeReturnPath("/podcasts/x?sentence=Hello%20everybody.")).toBe("/podcasts/x?sentence=Hello%20everybody.")
  })

  it("falls back to home when there is nothing to go back to", () => {
    expect(safeReturnPath(null)).toBe("/")
    expect(safeReturnPath(undefined)).toBe("/")
    expect(safeReturnPath("")).toBe("/")
  })

  /*
   * The reason this module exists. Each of these leaves the site, and each one gets there by a
   * different route — which is why the check resolves rather than pattern-matches.
   */
  it("refuses anything that leaves this origin", () => {
    expect(safeReturnPath("https://example.com/")).toBe("/")
    expect(safeReturnPath("http://example.com/podcasts/x")).toBe("/")
    // Protocol-relative: no scheme, still another host.
    expect(safeReturnPath("//example.com/")).toBe("/")
    expect(safeReturnPath("///example.com/")).toBe("/")
    // Some parsers fold a backslash to a slash, making this protocol-relative too.
    expect(safeReturnPath("\\\\example.com/")).toBe("/")
    expect(safeReturnPath("/\\example.com/")).toBe("/")
  })

  it("refuses a path that only resolves to a protocol-relative one", () => {
    expect(safeReturnPath("/.//example.com/")).toBe("/")
    expect(safeReturnPath("/x/..//example.com/")).toBe("/")
    expect(safeReturnPath("/%2e//example.com/")).toBe("/")
  })

  it("refuses a scheme that is not a location at all", () => {
    expect(safeReturnPath("javascript:alert(1)")).toBe("/")
    expect(safeReturnPath("data:text/html,<script>alert(1)</script>")).toBe("/")
  })

  it("drops the hash and any credentials rather than carrying them back", () => {
    expect(safeReturnPath("/podcasts/x#fragment")).toBe("/podcasts/x")
    expect(safeReturnPath("https://user:pass@example.com/x")).toBe("/")
  })

  it("normalises a bare or relative path onto one this router can push", () => {
    // A value that never starts with "/" cannot come from the app, but it must still resolve to
    // something pushable rather than to a different site.
    expect(safeReturnPath("podcasts/x")).toBe("/podcasts/x")
    expect(safeReturnPath("../../etc/passwd")).toBe("/etc/passwd")
  })
})
