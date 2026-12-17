import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { describe, it } from "node:test"

import { LIST_PATH, maxIdInHistory, nextEpisodeId, usedMaxId } from "./episode-ids.mjs"

describe("nextEpisodeId", () => {
  it("is one past the largest id in the list or ever used", () => {
    assert.equal(nextEpisodeId([{ id: 3 }, { id: 7 }], 0), 8)
    assert.equal(nextEpisodeId([{ id: 3 }, { id: 7 }], 9), 10)
    assert.equal(nextEpisodeId([], 0), 1)
  })
})

describe("maxIdInHistory", () => {
  it("reads ids from added, removed and unchanged lines of the list's diffs", () => {
    const log = [
      '+    "id": 4,',
      '-    "id": 12,',
      '     "id": 9,',
      '+    "description": "the \\"id\\": 99 in a sentence",',
    ].join("\n")
    assert.equal(maxIdInHistory(log), 12)
  })
})

describe("usedMaxId", () => {
  it("is at least every id the list has now", () => {
    const list = JSON.parse(execFileSync("git", ["show", `HEAD:${LIST_PATH}`], { encoding: "utf-8" }))
    assert.ok(usedMaxId() >= Math.max(...list.map(e => e.id)))
  })
})
