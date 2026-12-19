import assert from "node:assert/strict"
import { describe, it } from "node:test"

import cases from "./push-cases.json" with { type: "json" }
import { pushOptions, pushPayload } from "./push-payload.ts"

describe("pushPayload (push-cases.json)", () => {
  for (const { name, in: input, out } of cases.payload) it(name, () => assert.deepEqual(pushPayload(input), out))
})

describe("pushOptions (push-cases.json)", () => {
  for (const { topic, out } of cases.options) it(topic, () => assert.deepEqual(pushOptions(topic), out))
})
