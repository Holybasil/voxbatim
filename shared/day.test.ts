import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { describe, it } from "node:test"

import { learnerDayFor } from "./day.ts"

const inZone = (date, timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(date)

describe("learnerDayFor", () => {
  it("starts the day at midnight of the offset, and names a zone that agrees", () => {
    const at = new Date("2026-11-20T19:17:00Z")
    for (const [offset, day, label] of [
      [8, "2026-11-21", "UTC+8"],
      [-5, "2026-11-20", "UTC-5"],
      [0, "2026-11-20", "UTC"],
    ] as const) {
      const learner = learnerDayFor(offset)
      assert.equal(learner.dayKey(at), day)
      assert.equal(inZone(at, learner.zone), day)
      assert.equal(learner.label, label)
    }
  })

  it("starts each day at the offset's midnight, one millisecond after the day before ends", () => {
    for (const offset of [-5, 0, 8, 13]) {
      const learner = learnerDayFor(offset)
      const start = learner.dayStartOf("2026-03-01")
      assert.equal(learner.dayKey(start), "2026-03-01")
      assert.equal(learner.dayKey(new Date(start.getTime() - 1)), "2026-02-28")
    }
  })

  it("refuses an offset no zone has", () => {
    for (const offset of [5.5, 15, -13, "8" as never]) assert.throws(() => learnerDayFor(offset), /utcOffset/)
  })
})

const ROOT = new URL("../", import.meta.url)
const OWN_OFFSET = /\+08:00|Etc\/GMT-8\b|\b8 \* 3_?600|\b8 \* 60 \* 60|\b28_?800\b/

describe("the learner's offset", () => {
  it("is held by shared/day.ts alone", () => {
    const files = ["src", "shared", "scripts/lib", "scripts/mentor"].flatMap(dir =>
      (readdirSync(new URL(dir, ROOT), { recursive: true }) as string[])
        .filter(file => /\.(ts|tsx)$/.test(file) && !/\.test\./.test(file))
        .map(file => `${dir}/${file}`),
    )
    assert.ok(files.length > 100)
    assert.deepEqual(
      files.filter(file => OWN_OFFSET.test(readFileSync(new URL(file, ROOT), "utf8"))),
      [],
    )
  })
})
