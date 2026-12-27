import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { isPausedError } from "./db-paused.ts"

class NeonDbError extends Error {
  code: string | undefined
  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

describe("isPausedError", () => {
  it("recognises the driver's error for a project over its transfer quota", () => {
    assert.equal(
      isPausedError(
        new NeonDbError("Server error (HTTP status 402): Your project has exceeded the data transfer quota."),
      ),
      true,
    )
  })

  it("recognises a 402 whatever its body says", () => {
    assert.equal(isPausedError(new NeonDbError("Server error (HTTP status 402): ")), true)
  })

  it("recognises the quota sentences without the status", () => {
    assert.equal(isPausedError(new Error("Your project has exceeded the compute time quota.")), true)
    assert.equal(isPausedError(new Error("Your project has exceeded the data transfer quota.")), true)
  })

  it("recognises a compute that ran out of CU-hours", () => {
    assert.equal(isPausedError(new NeonDbError("compute time quota exceeded", "53000")), true)
  })

  it("leaves every other failure alone", () => {
    assert.equal(isPausedError(new NeonDbError("Server error (HTTP status 500): internal")), false)
    assert.equal(isPausedError(new NeonDbError("Error connecting to database: TypeError: fetch failed")), false)
    assert.equal(isPausedError(new NeonDbError("duplicate key", "23505")), false)
    assert.equal(isPausedError(new TypeError("fetch failed")), false)
    assert.equal(isPausedError(null), false)
    assert.equal(isPausedError("Server error (HTTP status 402)"), false)
  })
})
