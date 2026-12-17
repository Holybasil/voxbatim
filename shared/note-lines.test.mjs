import assert from "node:assert/strict"
import { describe, it } from "node:test"

import contract from "./note-lines.json" with { type: "json" }
import { locateNote } from "./note-lines.ts"

describe("shared/note-lines.json", () => {
  for (const { name, rows, anchor, expected } of contract.locateNoteCases) {
    it(name, () => {
      assert.deepEqual(
        locateNote(
          rows.map(text => ({ text })),
          anchor,
        ),
        expected,
      )
    })
  }
})
