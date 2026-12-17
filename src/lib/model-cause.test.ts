import Anthropic from "@anthropic-ai/sdk"
import { describe, expect, it } from "vitest"

import { ModelNotSetUp, isModelCause, modelCauseOf } from "./model-cause"

const headers = new Headers()
const apiError = (status: number, type: string, message: string) =>
  Anthropic.APIError.generate(status, { type: "error", error: { type, message } }, undefined, headers)
const streamError = (type: string) =>
  new Anthropic.APIError(undefined, { type: "error", error: { type, message: "x" } }, undefined, headers, type as never)

describe("modelCauseOf", () => {
  it("names a missing key", () => {
    expect(modelCauseOf(new ModelNotSetUp("ANT_KEY is not set"))).toBe("not-set-up")
  })

  it("names the provider refusing for credit, by billing error or the credit-balance 400", () => {
    expect(modelCauseOf(apiError(402, "billing_error", "Check your payment details."))).toBe("credit")
    expect(
      modelCauseOf(
        apiError(
          400,
          "invalid_request_error",
          "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
        ),
      ),
    ).toBe("credit")
  })

  it("names the provider overloaded or limiting us, before the response or inside the stream", () => {
    expect(modelCauseOf(apiError(529, "overloaded_error", "Overloaded"))).toBe("busy")
    expect(modelCauseOf(apiError(429, "rate_limit_error", "Too many requests"))).toBe("busy")
    expect(modelCauseOf(streamError("overloaded_error"))).toBe("busy")
  })

  it("leaves everything else unnamed", () => {
    expect(modelCauseOf(apiError(400, "invalid_request_error", "max_tokens: too large"))).toBeNull()
    expect(modelCauseOf(apiError(401, "authentication_error", "invalid x-api-key"))).toBeNull()
    expect(modelCauseOf(apiError(500, "api_error", "Internal server error"))).toBeNull()
    expect(modelCauseOf(new Anthropic.APIConnectionError({ message: "Connection error." }))).toBeNull()
    expect(modelCauseOf(new Error("answer is not JSON"))).toBeNull()
    expect(modelCauseOf(null)).toBeNull()
  })

  it("accepts only the causes it can give", () => {
    expect(isModelCause("credit")).toBe(true)
    expect(isModelCause("Your credit balance is too low")).toBe(false)
  })
})
