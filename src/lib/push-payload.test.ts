import { describe, expect, it } from "vitest"

import { CONFIRM_BODY, CONFIRM_TITLE } from "./push-payload"

describe("the confirmation", () => {
  it("says notifications are on", () => {
    expect(CONFIRM_TITLE).toBe("Notifications are on")
    expect(CONFIRM_BODY).toBe("I’ll let you know when your summary is ready.")
  })
})
