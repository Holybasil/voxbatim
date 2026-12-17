import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { endsSentence, vttToSentences } from "./vtt-to-sentences.mjs"

const oneCue = (text, from = "00:00:00.000", to = "00:00:30.000") => `WEBVTT\n\n${from} --> ${to}\n${text}\n`

const textsOf = vtt => vttToSentences(vtt).map(s => s.text)

describe("vttToSentences — sentence boundaries", () => {
  it("splits at sentence-ending punctuation and keeps the punctuation", () => {
    assert.deepEqual(textsOf(oneCue("One thing happened. Then another? And a third!")), [
      "One thing happened.",
      "Then another?",
      "And a third!",
    ])
  })

  it("joins cues that split a sentence across them", () => {
    const vtt =
      "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nThe sentence starts here\n\n00:00:02.000 --> 00:00:04.000\nand finishes here.\n"
    assert.deepEqual(textsOf(vtt), ["The sentence starts here and finishes here."])
  })

  it("does not end a sentence at a period followed by a lowercase word", () => {
    assert.deepEqual(
      textsOf(
        oneCue(
          "They protested the U.S. government's treatment of them. It's such an interesting architectural. problem.",
        ),
      ),
      ["They protested the U.S. government's treatment of them.", "It's such an interesting architectural. problem."],
    )
  })
})

describe("vttToSentences — long sentences", () => {
  it("keeps a sentence on one line however long it is", () => {
    const long =
      "And honestly, like, you know, like, the way a slow braise changes the texture of, like, the whole dish is what " +
      "keeps me coming back to the stove on cold evenings, because it's a really calm kind of cooking, and so on."
    assert.ok(long.length > 160)
    assert.deepEqual(textsOf(oneCue(long)), [long])
  })

  it("still forces a break in a run with no punctuation past maxChars", () => {
    const runOn = "alpha bravo charlie delta echo foxtrot golf hotel india juliet ".repeat(12).trim()
    const pieces = textsOf(oneCue(runOn))
    assert.ok(pieces.length > 1, "expected the run-on to be split")
    for (const piece of pieces) assert.ok(piece.length <= 600, `piece over maxChars: ${piece.length}`)
    assert.equal(pieces.join(" "), runOn)
  })
})

describe("vttToSentences — timing", () => {
  it("keeps sentences in order, contiguous and inside the cue", () => {
    const spans = vttToSentences(
      oneCue("The first one is here. The second one follows.", "00:00:10.000", "00:00:22.000"),
    )
    assert.equal(spans.length, 2)
    assert.ok(spans[0].startTime <= spans[0].endTime)
    assert.equal(spans[0].endTime, spans[1].startTime, "sentences must be contiguous")
    assert.ok(spans[0].startTime >= "00:00:10.000")
    assert.ok(spans[1].endTime <= "00:00:22.000")
  })
})

describe("endsSentence", () => {
  it("is true at terminal punctuation followed by a capital, nothing, or a quote", () => {
    assert.equal(endsSentence("It works.", "Then more."), true)
    assert.equal(endsSentence("Really?", undefined), true)
    assert.equal(endsSentence('He said "go."', "Next."), true)
  })

  it("is false without terminal punctuation or before a lowercase word", () => {
    assert.equal(endsSentence("the main chat", "And the side chat."), false)
    assert.equal(endsSentence("the sins of the U.S.", "government."), false)
    assert.equal(endsSentence("i.e.", "someone is going to take"), false)
  })

  it("is false after a title, even before a capital", () => {
    assert.equal(endsSentence("I have the craziest stories about Mr.", "Wonderful."), false)
    assert.equal(endsSentence("We asked Dr.", "Smith."), false)
    assert.equal(endsSentence("It was a big mess.", "Mr. Smith left."), true)
  })
})

describe("vttToSentences, around a title", () => {
  it("keeps a title and the name after it on one line", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:00.000 --> 00:00:06.000",
      "I have the craziest stories about Mr. Wonderful. So you brought it up.",
    ].join("\n")

    assert.deepEqual(
      vttToSentences(vtt).map(s => s.text),
      ["I have the craziest stories about Mr. Wonderful.", "So you brought it up."],
    )
  })
})
