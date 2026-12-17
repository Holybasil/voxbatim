import { describe, expect, it } from "vitest"

import { cronAuthorized, dispatchRequest } from "./mentor-alarm"

describe("cronAuthorized", () => {
  const secret = "s3cret-value-long-enough"

  it("refuses everything when no secret is configured", () => {
    expect(cronAuthorized("Bearer ", undefined)).toBe(false)
    expect(cronAuthorized("Bearer undefined", undefined)).toBe(false)
    expect(cronAuthorized(null, "")).toBe(false)
  })

  it("refuses a missing or wrong header", () => {
    expect(cronAuthorized(null, secret)).toBe(false)
    expect(cronAuthorized(secret, secret)).toBe(false)
    expect(cronAuthorized(`Bearer ${secret}x`, secret)).toBe(false)
    expect(cronAuthorized(`bearer ${secret}`, secret)).toBe(false)
  })

  it("accepts the exact bearer header", () => {
    expect(cronAuthorized(`Bearer ${secret}`, secret)).toBe(true)
  })
})

describe("dispatchRequest", () => {
  it("starts the workflow in the repository the site is deployed from", () => {
    expect(dispatchRequest("tok", "acme", "my-podcasts").url).toBe(
      "https://api.github.com/repos/acme/my-podcasts/actions/workflows/mentor-daily.yml/dispatches",
    )
  })

  it("names itself alarm, which shows in the run title", () => {
    expect(JSON.parse(String(dispatchRequest("tok", "acme", "my-podcasts").init.body)).inputs.source).toBe("alarm")
  })
})
