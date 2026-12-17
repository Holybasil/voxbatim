import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { cardKey, liveTiers, tierOf } from "./tiers.mjs"

const cases = JSON.parse(readFileSync(new URL("../../shared/tiers-cases.json", import.meta.url), "utf8"))

describe("tierOf (shared/tiers-cases.json)", () => {
  for (const { intervalDays, tier } of cases.tierOf)
    it(`${intervalDays} days is ${tier}`, () => assert.equal(tierOf(intervalDays), tier))
})

describe("liveTiers (shared/tiers-cases.json)", () => {
  for (const { name, cards, units, tiers } of cases.liveTiers)
    it(name, () => {
      assert.deepEqual(
        liveTiers(cards, units),
        new Map(tiers.map(row => [cardKey(row.lemmaKey, row.senseNo), row.tier])),
      )
    })
})
