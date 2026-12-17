import { describe, expect, it } from "vitest"

import { newAccountId } from "./account-id"

describe("newAccountId", () => {
  it("keeps Google's sub, so ids written before accounts existed still name their account", () => {
    expect(newAccountId("google", "104857600000000000001", () => "random")).toBe("104857600000000000001")
  })

  it("gives any other provider a fresh random id, never that provider's own", () => {
    expect(newAccountId("github", "12", () => "5f0c6a3e-random")).toBe("5f0c6a3e-random")
  })
})
