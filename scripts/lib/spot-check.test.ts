import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { DEFAULTS, REASON_WEIGHT, pickSpotChecks } from "./spot-check.ts"

/**
 * A unique lowercase word per index. Digits would trip the numeral rule and repeated text would make
 * every sentence share one translation key, so neither is usable for filler.
 */
const word = n => {
  let s = ""
  let v = n
  do {
    s = String.fromCharCode(97 + (v % 26)) + s
    v = Math.floor(v / 26)
  } while (v > 0)
  return s
}

/** n plain sentences that trip no rule: unique text, terminal punctuation, lowercase start, no digits. */
const plain = (n, at = 0) =>
  Array.from({ length: n }, (_, i) => ({
    start: at + i,
    end: at + i + 1,
    text: `${i % 2 ? "and" : "so"} the quiet ordinary line called ${word(i)} goes on.`,
  }))

/**
 * Translations at the measured median ratio (~0.31 zh chars per en char), so no ratio flag fires.
 *
 * Each one is made distinct. Repeating a single Chinese string across every line — the obvious way to
 * write this helper — trips `translation-duplicate` on all of them and buries whatever the test was
 * actually about.
 */
const translate = sentences =>
  Object.fromEntries(
    sentences.map((s, i) => {
      const n = Math.max(2, Math.round(s.text.length * 0.31))
      return [s.text, `第${word(i)}句${"字".repeat(n - 2)}`]
    }),
  )

const reasonsAt = (result, index) => result.picks.find(p => p.index === index)?.reasons ?? []
const has = (result, index, reason) => reasonsAt(result, index).includes(reason)

describe("pickSpotChecks — shape", () => {
  it("returns an empty result for an empty episode instead of throwing", () => {
    assert.deepEqual(pickSpotChecks({ sentences: [] }), { picks: [], omitted: {}, flagged: 0 })
    assert.deepEqual(pickSpotChecks({ sentences: undefined }), { picks: [], omitted: {}, flagged: 0 })
  })

  it("never exceeds maxPicks", () => {
    const sentences = plain(400)
    const { picks } = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(picks.length <= DEFAULTS.maxPicks, `${picks.length} picks`)
  })

  it("comes back ordered by position, so it can be worked through top to bottom", () => {
    const sentences = plain(200)
    const { picks } = pickSpotChecks({ sentences, translations: translate(sentences) })
    const indices = picks.map(p => p.index)
    assert.deepEqual(
      indices,
      [...indices].sort((a, b) => a - b),
    )
  })

  it("does not let one reason own the whole list", () => {
    // A translate run that half-failed, giving forty different sentences one translation, is the
    // realistic version of this: without a cap it fills every slot with translation-duplicate.
    const sentences = plain(60)
    const translations = translate(sentences)
    for (let i = 0; i < 40; i++) translations[sentences[i].text] = "同样的译文"

    const { picks } = pickSpotChecks({ sentences, translations }, { maxPerReason: 6 })
    const dupes = picks.filter(p => p.reasons[0] === "translation-duplicate")
    assert.ok(dupes.length <= 6, `${dupes.length} duplicate picks`)
    assert.ok(
      picks.some(p => p.reasons[0] !== "translation-duplicate"),
      "other reasons were crowded out entirely",
    )
  })

  it("counts what the caps held back instead of dropping it silently", () => {
    /*
     * The cap is hard and the list may come back short — padding it from the held-back picks was
     * tried and removed, because those are by definition more of the same reason. What the cap
     * refused has to be reported, or a run that hid 34 duplicate translations reads as a clean one.
     */
    const sentences = plain(60)
    const translations = translate(sentences)
    for (let i = 0; i < 40; i++) translations[sentences[i].text] = "同样的译文"

    const { picks, omitted, flagged } = pickSpotChecks({ sentences, translations }, { maxPerReason: 6 })
    assert.ok(omitted["translation-duplicate"] > 0)
    assert.equal(picks.length + Object.values(omitted).reduce((a, b) => a + b, 0), flagged)
  })

  it("reports nothing omitted when everything flagged fits", () => {
    const sentences = plain(30)
    const { picks, omitted, flagged } = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.deepEqual(omitted, {})
    assert.equal(picks.length, flagged)
  })

  it("ranks a line on its strongest reason, not the sum of weak ones", () => {
    // Five weak flags must not outrank one certain defect, or the list fills with noise.
    const sentences = plain(40)
    sentences[10].text = "In 2015 the NASA budget was $4, 5, 6." // numeral + acronym together
    const translations = translate(sentences)
    delete translations[sentences[20].text] // the certain defect

    const { picks } = pickSpotChecks({ sentences, translations })
    const weak = picks.find(p => p.index === 10)!
    const certain = picks.find(p => p.index === 20)!
    assert.ok(weak.reasons.length >= 2)
    assert.equal(certain.weight, REASON_WEIGHT["translation-missing"])
    assert.ok(certain.weight > weak.weight)
  })
})

describe("pickSpotChecks — the fragment rule", () => {
  it("flags a line that ends mid-sentence where the next line does not continue in lowercase", () => {
    const sentences = plain(10)
    sentences[4].text = "I would go out for dinner,"
    sentences[5].text = "Then everything changed."

    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(has(result, 4, "fragment"))
  })

  it("does NOT flag a line continued in lowercase by the next one", () => {
    /*
     * This is the whole refinement. The unrefined rule — "no terminal punctuation" alone — fires on
     * 16.1% of the shipped library (235 of 1461 lines) because the splitter deliberately breaks long
     * cues mid-clause. Requiring the next line to also read as a new sentence takes it to 0.2%.
     */
    const sentences = plain(10)
    sentences[4].text = "I would go out for dinner,"
    sentences[5].text = "then everything changed."

    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(!has(result, 4, "fragment"))
  })

  it("does not flag the last line, which has nothing after it to judge against", () => {
    const sentences = plain(10)
    sentences[9].text = "trailing off with no punctuation"

    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(!has(result, 9, "fragment"))
  })

  it("accepts a closing quote or bracket after the terminal mark", () => {
    const sentences = plain(10)
    sentences[3].text = 'She said "that is enough."'
    sentences[4].text = "Everyone agreed."

    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(!has(result, 3, "fragment"))
  })
})

describe("pickSpotChecks — ad seams", () => {
  it("flags the lines on both sides of the join", () => {
    const sentences = plain(20)
    const result = pickSpotChecks({ sentences, translations: translate(sentences), seams: [10] })

    // Line 9 ends at 10.0, so it is the first to reach the seam; its neighbours straddle the splice.
    assert.ok(has(result, 9, "ad-seam"))
    assert.ok(has(result, 10, "ad-seam"))
    assert.ok(has(result, 8, "ad-seam"))
  })

  it("ignores a seam past the end rather than indexing off the array", () => {
    const sentences = plain(5)
    const { picks } = pickSpotChecks({ sentences, translations: translate(sentences), seams: [999] })
    assert.ok(picks.every(p => !p.reasons.includes("ad-seam")))
  })
})

describe("pickSpotChecks — edges and drift", () => {
  it("flags the first and last lines", () => {
    const sentences = plain(50)
    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(has(result, 0, "edge"))
    assert.ok(has(result, 49, "edge"))
  })

  it("takes the worst drift measurements, not the first ones reported", () => {
    const sentences = plain(60)
    const drift = [
      { index: 5, distance: 1.6 },
      { index: 40, distance: 9.9 },
      { index: 41, distance: 8.8 },
      { index: 42, distance: 7.7 },
      { index: 43, distance: 6.6 },
      { index: 44, distance: 5.5 },
      { index: 45, distance: 4.4 },
    ]
    const result = pickSpotChecks({ sentences, translations: translate(sentences), drift }, { driftPicks: 2 })
    assert.ok(has(result, 40, "silence-drift"))
    assert.ok(has(result, 41, "silence-drift"))
    assert.ok(!has(result, 5, "silence-drift"))
  })
})

describe("pickSpotChecks — translations", () => {
  it("flags a sentence with no translation", () => {
    const sentences = plain(30)
    const translations = translate(sentences)
    delete translations[sentences[7].text]

    const result = pickSpotChecks({ sentences, translations })
    assert.ok(has(result, 7, "translation-missing"))
  })

  it("treats an empty string as missing rather than as a translation", () => {
    const sentences = plain(30)
    const translations = translate(sentences)
    translations[sentences[7].text] = ""

    const result = pickSpotChecks({ sentences, translations })
    assert.ok(has(result, 7, "translation-missing"))
  })

  it("flags both lines when two different sentences share one translation", () => {
    const sentences = plain(30)
    sentences[3].text = "The first distinct sentence here."
    sentences[9].text = "A completely different sentence."
    const translations = translate(sentences)
    translations[sentences[3].text] = "同一句中文译文在这里出现"
    translations[sentences[9].text] = "同一句中文译文在这里出现"

    const result = pickSpotChecks({ sentences, translations })
    assert.ok(has(result, 3, "translation-duplicate"))
    assert.ok(has(result, 9, "translation-duplicate"))
  })

  it("does not flag a duplicate when the English is also identical", () => {
    // A repeated line legitimately gets the same translation; index.zh.json is keyed by the text.
    const sentences = plain(30)
    sentences[3].text = "Exactly the same words."
    sentences[9].text = "Exactly the same words."
    const translations = { ...translate(sentences), "Exactly the same words.": "完全相同的话" }

    const result = pickSpotChecks({ sentences, translations })
    assert.ok(!has(result, 3, "translation-duplicate"))
    assert.ok(!has(result, 9, "translation-duplicate"))
  })

  const sharing = (a: string, b: string, zh = "同一句中文") => {
    const sentences = plain(30)
    sentences[3].text = a
    sentences[9].text = b
    const translations = { ...translate(sentences), [a]: zh, [b]: zh }
    const result = pickSpotChecks({ sentences, translations })
    return [has(result, 3, "translation-duplicate"), has(result, 9, "translation-duplicate")]
  }

  it("does not flag short replies that share a translation", () => {
    assert.deepEqual(sharing("Yeah.", "Mm-hmm, right."), [false, false])
    assert.deepEqual(sharing("Yes, yes, yes, yes.", "Yeah, yeah, yeah."), [false, false])
  })

  it("flags short replies when only one of them is a negation", () => {
    assert.deepEqual(sharing("Yes.", "No."), [true, true])
    assert.deepEqual(sharing("Right.", "I don't."), [true, true])
  })

  it("does not flag the same passage said twice with words added", () => {
    // The cold open replays a line from the body; whisper hears the same audio with an "And" or a comma more.
    assert.deepEqual(
      sharing(
        "I've heard from a lot of engineers just like, I really miss what it used to be.",
        "And I've heard from a lot of engineers just like I really miss what it used to be.",
      ),
      [false, false],
    )
    assert.deepEqual(
      sharing(
        "Why the explosion of forward deployed engineering?",
        "Why the explosion of forward-deployed engineering?",
      ),
      [false, false],
    )
  })

  it("flags a sentence that adds more than four words to another", () => {
    assert.deepEqual(sharing("So what did you do?", "So what did you do after you left Google that year?"), [
      true,
      true,
    ])
  })

  it("flags the same passage when only one of them says not", () => {
    assert.deepEqual(sharing("That's the whole point of it.", "That's not the whole point of it."), [true, true])
  })

  it("flags the same passage when one word changed", () => {
    // Same audio heard twice as two different words: one of the two lines is misheard.
    assert.deepEqual(
      sharing(
        "One of the main mistakes people make is thinking that pull is a thing that a company has.",
        "One of the main mistakes people make is thinking that pole is a thing that a company has.",
      ),
      [true, true],
    )
  })

  it("flags a translation far outside the measured length band, in both directions", () => {
    const sentences = plain(30)
    const translations = translate(sentences)
    translations[sentences[5].text] = "短" // ratio well under 0.15
    translations[sentences[6].text] = "字".repeat(sentences[6].text.length) // ratio 1.0

    const result = pickSpotChecks({ sentences, translations })
    assert.ok(has(result, 5, "translation-ratio"))
    assert.ok(has(result, 6, "translation-ratio"))
  })

  it("leaves translations at the measured median ratio alone", () => {
    const sentences = plain(30)
    const { picks } = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(picks.every(p => !p.reasons.includes("translation-ratio")))
  })
})

describe("pickSpotChecks — whisper's weak ground", () => {
  it("flags digits, currency and percentages", () => {
    const sentences = plain(30)
    sentences[11].text = "It cost $4 million, about 12% of the budget."
    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(has(result, 11, "numeral"))
  })

  it("flags consecutive capitals but not a single capitalised word", () => {
    const sentences = plain(30)
    sentences[12].text = "We were watching TV at the time."
    sentences[13].text = "Sarah agreed with the plan entirely."
    const result = pickSpotChecks({ sentences, translations: translate(sentences) })
    assert.ok(has(result, 12, "acronym"))
    assert.ok(!has(result, 13, "acronym"))
  })

  it("takes the length extremes as a top-N, not by threshold", () => {
    const sentences = plain(60)
    sentences[30].text = `${"very long ".repeat(30)}end.`
    sentences[31].text = "No."

    const result = pickSpotChecks({ sentences, translations: translate(sentences) }, { lengthPicks: 1 })
    assert.ok(has(result, 30, "longest"))
    assert.ok(has(result, 31, "shortest"))
  })
})
