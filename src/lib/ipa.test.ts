import { describe, expect, it } from "vitest"

import ipa from "../../shared/ipa.json"
import { pieceText, spansOf } from "../../shared/shadow.ts"
import { respelledPieces } from "./ipa"

const respelled = (names: readonly string[], counts: readonly number[]) =>
  respelledPieces(
    names,
    spansOf(
      names.length,
      counts.map(phonemes => ({ phonemes, accuracy: null })),
    ),
  ).map(pieceText)

describe("respelled (Wikipedia's pronunciation respelling key)", () => {
  const cases: [string, string[], number[], string][] = [
    ["candidate", ["k", "ae", "n", "d", "ih", "d", "ey", "t"], [3, 2, 3], "kan·dih·dayt"],
    ["manager", ["m", "ae", "n", "ax", "jh", "ax", "r"], [3, 1, 3], "man·ə·jər"],
    ["totally", ["t", "ow", "t", "ax", "l", "iy"], [2, 2, 2], "toh·tə·lee"],
    ["curious", ["k", "y", "uh", "r", "iy", "ax", "s"], [3, 2, 2], "kyuu·ree·əs"],
    ["describe", ["d", "ax", "s", "k", "r", "ay", "b"], [2, 5], "də·skrybe"],
    ["item", ["ay", "t", "ax", "m"], [1, 3], "eye·təm"],
    ["work", ["w", "er", "r", "k"], [4], "wurk"],
    ["butter", ["b", "ah", "t", "ax", "r"], [2, 3], "buh·tər"],
    ["better", ["b", "eh", "t", "ax", "r"], [2, 3], "beh·tər"],
  ]
  for (const [word, names, counts, out] of cases) it(word, () => expect(respelled(names, counts).join("·")).toBe(out))

  it("has a spelling for each of the 40 sounds", () => {
    expect(Object.keys(ipa.respell.phonemes).sort()).toEqual(Object.keys(ipa.phonemes).sort())
  })
})
