import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { MAX_WORD_SECONDS, wordsFromTranscription } from "./whisper-words.mjs"

/** A token as whisper-cli's --output-json-full writes it. `t_dtw` is centiseconds, and it is an END. */
const token = (text, t_dtw) => ({ text, t_dtw, id: 1, p: 0.99 })
const segment = (...tokens) => ({ text: tokens.map(t => t.text).join(""), tokens })

describe("wordsFromTranscription", () => {
  it("merges sub-word tokens on the leading-space convention", () => {
    // "ChatGPT" is four tokens and one word. Only a leading space starts a new one.
    const words = wordsFromTranscription([
      segment(token("[_BEG_]", -1), token(" Chat", 100), token("G", 104), token("PT", 108), token(" works", 130)),
    ])

    assert.deepEqual(
      words.map(w => w.text),
      ["ChatGPT", "works"],
    )
  })

  it("takes a word's end from its LAST token, not its first", () => {
    // Under end-semantics the first token's t_dtw is a point in the middle of the word. Taking it
    // put every multi-token word's boundary early by however long its tail took to say.
    const [chatgpt] = wordsFromTranscription([segment(token(" Chat", 100), token("G", 104), token("PT", 108))])

    assert.equal(chatgpt.end, 1.08)
  })

  it("reads t_dtw as centiseconds", () => {
    const words = wordsFromTranscription([segment(token(" Empathy", 48), token(" and", 88))])

    assert.equal(words[0].end, 0.48)
    assert.equal(words[1].end, 0.88)
  })

  it("starts a word where the previous one ended", () => {
    /*
     * The whole correction. t_dtw is where a word finishes, so the moment it *begins* is the moment
     * the word before it stopped — which is what a progressive highlight has to switch on. Reading
     * t_dtw as the start instead lights every word as its audio ends.
     */
    const words = wordsFromTranscription([segment(token(" Empathy", 48), token(" and", 88), token(" so", 110))])

    assert.equal(words[1].start, 0.48) // "and" begins where "Empathy" ended
    assert.equal(words[2].start, 0.88)
  })

  it("does not light a word through the silence in front of it", () => {
    // After a long pause the previous word's end is far away, so the start is capped instead —
    // otherwise the word lights seconds early, in silence.
    const words = wordsFromTranscription([segment(token(" Before", 100), token(" after", 900))])

    assert.equal(words[1].start, 9 - MAX_WORD_SECONDS)
  })

  it("never starts a word before the file does", () => {
    const [first] = wordsFromTranscription([segment(token(" Empathy", 20))])

    assert.equal(first.start, 0)
  })

  it("keeps starts non-decreasing and never after their own end", () => {
    const words = wordsFromTranscription([
      segment(token(" One", 10), token(" two", 20), token(" three", 400), token(" four", 412)),
    ])

    for (const [i, w] of words.entries()) {
      assert.ok(w.start <= w.end, `${w.text} starts after it ends`)
      if (i) assert.ok(w.start >= words[i - 1].start, `${w.text} starts before the word before it`)
    }
  })

  it("drops whisper's special tokens without letting them start a word", () => {
    const words = wordsFromTranscription([segment(token("[_BEG_]", -1), token(" Hello", 10), token("[_TT_120]", -1))])

    assert.deepEqual(
      words.map(w => w.text),
      ["Hello"],
    )
  })

  it("throws when a real token has no DTW timestamp", () => {
    /*
     * The flash-attention trap, and the only reason this check exists: `-dtw` with flash attention
     * on produces t_dtw: -1 on every token, with exit code 0, no error, and one line in the log.
     * Silently emitting whisper's own coarse timestamps instead would be a median 540ms out.
     */
    assert.throws(() => wordsFromTranscription([segment(token(" Hello", -1))]), /t_dtw|flash|-nfa/i)
  })

  it("carries on across segments", () => {
    const words = wordsFromTranscription([segment(token(" One", 10), token(" two", 20)), segment(token(" three", 30))])

    assert.deepEqual(
      words.map(w => w.text),
      ["One", "two", "three"],
    )
    assert.equal(words[2].start, 0.2) // the segment boundary is not a word boundary
  })

  it("returns nothing for an empty transcription", () => {
    assert.deepEqual(wordsFromTranscription([]), [])
    assert.deepEqual(wordsFromTranscription([segment(token("[_BEG_]", -1))]), [])
  })
})
