import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { unseenCount } from "../../shared/unseen.ts"
import { latestNotes } from "./unseen.mjs"

const cases = JSON.parse(readFileSync(new URL("../../shared/unseen-cases.json", import.meta.url), "utf8"))

describe("unseenCount (shared/unseen-cases.json)", () => {
  for (const { name, day, week, count } of cases)
    it(name, () => {
      const { latestDay, latestWeek } = latestNotes(day ?? undefined, week ?? undefined)
      assert.equal(unseenCount({ day: latestDay, week: latestWeek }), count)
    })
})
