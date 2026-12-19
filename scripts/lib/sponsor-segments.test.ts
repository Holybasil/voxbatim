import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  SPONSOR_LIMITS,
  type SeamPlacement,
  type SeamRequest,
  appleSentencesOutside,
  buildSponsorPrompt,
  parseSponsorReply,
  placeSponsorSeam,
  planSponsorCuts,
  sentencesInRows,
} from "./sponsor-segments.ts"
import { secondsToTimestamp } from "./vtt-to-sentences.ts"

type Placed = Extract<SeamPlacement, { at: number }>

const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })

const rows = [
  row(400, 447.16, "So we opened it in a month."),
  row(
    447.16,
    465.88,
    "And then that brought us the spring menu we launched a few weeks ago. This episode is brought to you by Brightdesk.",
  ),
  row(465.88, 482.78, "If you're running a busy kitchen, Brightdesk turns bookings into full tables."),
  row(482.78, 510.56, "Visit brightdesk.example to get started."),
  row(510.56, 530, "And now, back to our episode. So let's talk about the dinner rush."),
  row(530, 545, "The dinner rush is hard."),
]

const word = (start, end, text) => ({ start, end, text })
const appleWords = [
  word(447.3, 447.6, "And"),
  word(447.6, 447.9, "then"),
  word(450.3, 450.5, "a"),
  word(450.5, 450.7, "few"),
  word(450.7, 450.9, "weeks"),
  word(450.9, 451.1, "ago."),
  word(451.6, 452.0, "This"),
  word(452.0, 452.3, "episode"),
  word(470, 471, "Brightdesk"),
  word(500, 501, "Visit"),
  word(501, 502, "brightdesk.example."),
  word(518.0, 519.0, "And"),
  word(519.0, 519.5, "now"),
  word(519.5, 520.0, "back"),
  word(520.5, 521.0, "episode."),
  word(521.56, 521.8, "So"),
  word(521.8, 522.0, "let's"),
  word(522.0, 522.2, "talk"),
  word(522.2, 522.4, "about"),
  word(522.4, 522.6, "the"),
  word(522.6, 523.0, "dinner"),
]

const sponsor = {
  category: "sponsor",
  brand: "Brightdesk",
  confidence: 0.95,
  evidence: { url: "brightdesk.example", code: null, phrase: "brought to you by" },
  beforeLine: 2,
  beforeText: "And then that brought us the spring menu we launched a few weeks ago.",
  afterLine: 5,
  afterText: "So let's talk about the dinner rush.",
  reason: "A sponsor read",
}

describe("buildSponsorPrompt", () => {
  it("numbers the caption lines from 1 with their start and adds Apple's sentences when there are some", () => {
    const prompt = buildSponsorPrompt({
      rows: rows.slice(0, 2),
      apple: [{ start: 447.3, text: "And then a few weeks ago." }],
    })
    assert.match(prompt, /<captions>\n\[1\] 06:40 So we opened it in a month\.\n\[2\] 07:27 And then/)
    assert.match(prompt, /<apple>\n\[07:27\] And then a few weeks ago\.\n<\/apple>/)
  })

  it("leaves Apple out when there is none", () => {
    assert.doesNotMatch(buildSponsorPrompt({ rows, apple: null }), /<apple>/)
  })
})

describe("parseSponsorReply", () => {
  it("reads the segments", () => {
    assert.deepEqual(parseSponsorReply(JSON.stringify({ segments: [sponsor] }), rows.length), [sponsor])
  })

  it("throws on a line number past the end, so the call is retried", () => {
    assert.throws(
      () => parseSponsorReply(JSON.stringify({ segments: [{ ...sponsor, afterLine: 7 }] }), rows.length),
      /afterLine/,
    )
  })

  it("throws on an unknown category", () => {
    assert.throws(
      () => parseSponsorReply(JSON.stringify({ segments: [{ ...sponsor, category: "ad" }] }), rows.length),
      /category/,
    )
  })
})

const placed = (...args: Parameters<typeof placeSponsorSeam>) => placeSponsorSeam(...args) as Placed

const plan = (segments, extra = {}) =>
  planSponsorCuts({ rows, segments, appleWords, sameDelivery: true, adCuts: [], duration: 545, ...extra })

describe("planSponsorCuts", () => {
  it("cuts from a quarter second after the sentence before to a quarter second before the sentence after, on Apple's words", () => {
    const [s] = plan([sponsor])
    assert.equal(s.reason, null)
    assert.deepEqual(s.cut, [451.35, 521.31])
    assert.deepEqual(s.join, {
      cut: [451.35, 521.31],
      before: { line: 1, text: "And then that brought us the spring menu we launched a few weeks ago." },
      after: { line: 4, text: "So let's talk about the dinner rush." },
    })
    assert.deepEqual(s.delivered, [451.35, 521.31])
    assert.deepEqual(s.appleSkip, [451.1, 521.56])
  })

  it("puts the cut on the delivered timeline when ads were cut before", () => {
    const [s] = plan([sponsor], {
      adCuts: [[0, 100]],
      appleWords: appleWords.map(w => ({ ...w, start: w.start + 100, end: w.end + 100 })),
    })
    assert.deepEqual(s.cut, [451.35, 521.31])
    assert.deepEqual(s.delivered, [551.35, 621.31])
  })

  it("finds the sentences in Apple when whisper misheard a word in them", () => {
    const [s] = plan([{ ...sponsor, afterText: "So let's talk about the dinner rush." }], {
      appleWords: appleWords.map(w => (w.text === "talk" ? { ...w, text: "walk" } : w)),
    })
    assert.deepEqual(s.cut, [451.35, 521.31])
  })

  it("picks the sentence whose words run in order when its last words come up more than once nearby", () => {
    const echo = [
      word(441, 441.2, "then"),
      word(441.2, 441.4, "a"),
      word(441.4, 441.6, "few"),
      word(441.6, 441.8, "weeks"),
      word(441.8, 442, "ago."),
    ]
    const [s] = plan([sponsor], { appleWords: [...echo, ...appleWords] })
    assert.deepEqual(s.cut, [451.35, 521.31])
  })

  it("finds the sentence when Apple heard its last word a little differently", () => {
    const [s] = plan([sponsor], { appleWords: appleWords.map(w => (w.text === "ago." ? { ...w, text: "agos." } : w)) })
    assert.deepEqual(s.cut, [451.35, 521.31])
  })

  it("lists self-promotion and sponsor roll calls without cutting them", () => {
    const out = plan([
      { ...sponsor, category: "self_promo", brand: "The Back Burner Letter" },
      { ...sponsor, category: "sponsor_mention" },
    ])
    assert.deepEqual(
      out.map(s => [s.cut, s.reason]),
      [
        [null, "the show's own promotion, not cut"],
        [null, "only names the sponsors, not cut"],
      ],
    )
  })

  it("does not cut what it is unsure of", () => {
    const [s] = plan([{ ...sponsor, confidence: 0.7 }])
    assert.equal(s.cut, null)
    assert.match(s.reason!, /confidence 0\.7/)
  })

  it("does not cut without evidence beyond the brand", () => {
    const [s] = plan([{ ...sponsor, evidence: { url: null, code: null, phrase: null } }])
    assert.equal(s.cut, null)
    assert.match(s.reason!, /evidence/)
  })

  it("does not cut on evidence the captions between the two sentences do not hold", () => {
    const [s] = plan([{ ...sponsor, evidence: { url: "acme.com", code: null, phrase: null } }])
    assert.equal(s.cut, null)
    assert.match(s.reason!, /acme\.com/)
  })

  it("does not cut when the sentence after still names the brand", () => {
    const [s] = plan([{ ...sponsor, afterLine: 4, afterText: "Visit brightdesk.example to get started." }])
    assert.equal(s.cut, null)
    assert.match(s.reason!, /sentence after.*Brightdesk|sentence after.*brightdesk\.example/)
  })

  it("does not cut when a sentence is not in its line", () => {
    const [s] = plan([{ ...sponsor, beforeText: "We had a great launch." }])
    assert.equal(s.cut, null)
    assert.match(s.reason!, /is not on line 2/)
  })

  it("does not cut when Apple has no such sentence", () => {
    const [s] = plan([sponsor], { appleWords: appleWords.filter(w => !/weeks|ago/.test(w.text)) })
    assert.equal(s.cut, null)
    assert.match(s.reason!, /Apple/)
  })

  it(`does not cut a stretch shorter than ${SPONSOR_LIMITS.minSeconds}s or longer than ${SPONSOR_LIMITS.maxSeconds}s`, () => {
    const [s] = plan([sponsor], { limits: { ...SPONSOR_LIMITS, minSeconds: 100 } })
    assert.equal(s.cut, null)
    assert.match(s.reason!, /length/)
  })

  it("does not cut when the sentence before starts inside the cut", () => {
    const shifted = [...rows]
    shifted[1] = row(452, 465.88, rows[1].text)
    const [s] = plan([sponsor], { rows: shifted })
    assert.equal(s.cut, null)
    assert.match(s.reason!, /line 2/)
  })

  it("does not cut when Apple puts a sentence inside an ad that was cut before", () => {
    const [s] = plan([sponsor], { adCuts: [[451, 460]] })
    assert.equal(s.cut, null)
    assert.match(s.reason!, /inside an ad already cut/)
  })

  it("does not cut without Apple's word times for this very audio", () => {
    const whole = [...rows]
    whole[1] = row(447.16, 451, "And then that brought us the spring menu we launched a few weeks ago.")
    whole[2] = row(
      451,
      482.78,
      "This episode is brought to you by Brightdesk. Brightdesk turns bookings into full tables.",
    )
    whole[4] = row(521, 530, "So let's talk about the dinner rush.")
    for (const extra of [{ appleWords: null }, {}]) {
      const [s] = plan([sponsor], { rows: whole, sameDelivery: false, ...extra })
      assert.equal(s.cut, null)
      assert.match(s.reason!, /this delivery/)
    }
  })

  it("cuts to the very end of the audio, unrounded, when the read closes the episode", () => {
    const [s] = plan([{ ...sponsor, afterLine: null, afterText: null }], {
      duration: 545.004898,
      limits: { ...SPONSOR_LIMITS, maxSeconds: 600 },
    })
    assert.deepEqual(s.cut, [451.35, 545.004898])
    assert.deepEqual(s.appleSkip, [451.1, null])
  })

  it("does not cut evidence-backed reads just because whisper split the brand name", () => {
    const split = rows.map(r => ({ ...r, text: r.text.replaceAll("Brightdesk", "Bright desk") }))
    const [s] = plan([sponsor], { rows: split })
    assert.deepEqual(s.cut, [451.35, 521.31])
  })

  it("cuts to the start of the file when the read opens the episode", () => {
    const [s] = plan([{ ...sponsor, beforeLine: null, beforeText: null }], {
      limits: { ...SPONSOR_LIMITS, maxSeconds: 600 },
    })
    assert.deepEqual(s.cut, [0, 521.31])
    assert.equal(s.join!.before, null)
  })

  it("does not cut a second segment whose sentence before is the first one's sentence after", () => {
    const out = plan([
      sponsor,
      {
        ...sponsor,
        beforeLine: 5,
        beforeText: sponsor.afterText,
        afterLine: 6,
        afterText: "The dinner rush is hard.",
      },
    ])
    assert.notEqual(out[0].cut, null)
    assert.equal(out[1].cut, null)
    assert.match(out[1].reason!, /overlaps/)
  })

  it("does not cut a segment that overlaps the one before it", () => {
    const out = plan([sponsor, { ...sponsor, beforeLine: 3, beforeText: rows[2].text }])
    assert.equal(out[1].cut, null)
    assert.match(out[1].reason!, /overlaps/)
  })
})

const heard = (...pairs) => pairs.map(([text, end]) => ({ text, end }))
const quiet = (...ranges) => [{ level: "-38dB", ranges }]

describe("placeSponsorSeam", () => {
  it("starts the cut in the pause after the sentence before when Apple put it inside the read", () => {
    const words = heard(
      ["becomes", 1787.5],
      ["really,", 1787.9],
      ["really", 1788.2],
      ["important.", 1789.0],
      ["This", 1789.5],
      ["season's", 1789.9],
      ["supporting", 1790.4],
      ["sponsor", 1790.8],
    )
    const s = placed({
      edge: "start",
      near: 1790.27,
      sentence: "And so keeping a tidy counter becomes really, really important.",
      words,
      silence: quiet([1789.05, 1789.3]),
    })
    assert.equal(s.how, "silence")
    assert.ok(s.at >= 1789.05 && s.at <= 1789.3, `${s.at}`)
    assert.deepEqual(s.between, ["important.", "This"])
  })

  it("does not take a pause that starts after the read's first word has begun", () => {
    const words = heard(
      ["becomes", 1787.5],
      ["really,", 1787.9],
      ["really", 1788.2],
      ["important.", 1789.0],
      ["This", 1789.5],
      ["season's", 1789.9],
    )
    const s = placed({
      edge: "start",
      near: 1789.6,
      sentence: "becomes really, really important.",
      words: words.map((w, k) => ({ ...w, start: k ? words[k - 1].end : w.end - 0.3 })),
      silence: quiet([1789.45, 1789.6]),
    })
    assert.deepEqual([s.at, s.how], [1789, "word"])
  })

  it("ends the cut right where the last word of the read ends when there is no pause before the sentence after", () => {
    const words = heard(
      ["two-week", 166.1],
      ["trial", 166.5],
      ["at", 166.6],
      ["gigbay.example/burner.", 168.29],
      ["Marta,", 168.7],
      ["welcome", 169.0],
      ["to", 169.1],
      ["the", 169.2],
      ["podcast.", 169.8],
    )
    const s = placeSponsorSeam({
      edge: "end",
      near: 167.93,
      sentence: "Marta, welcome to the podcast.",
      words,
      silence: quiet(),
    })
    assert.deepEqual(s, {
      at: 168.29,
      how: "word",
      between: ["gigbay.example/burner.", "Marta,"],
      gap: [168.29, 168.7],
    })
  })

  it("without a pause, never ends the cut after Apple's start of the sentence after", () => {
    const words = heard(
      ["across", 2511.8],
      ["the", 2511.9],
      ["trade.", 2512.6],
      ["-", 2513.29],
      ["But", 2513.6],
      ["why", 2513.8],
      ["don't", 2514.0],
      ["you", 2514.1],
      ["take", 2514.2],
    )
    const s = placed({
      edge: "end",
      near: 2512.91,
      sentenceEdge: 2513.16,
      sentence: "But why don't you take us back to, like, when you started in the trade?",
      words,
      silence: quiet(),
    })
    assert.deepEqual([s.at, s.how, s.between], [2512.6, "word", ["trade.", "But"]])
    const late = placed({
      edge: "end",
      near: 2512.91,
      sentenceEdge: 2513.16,
      sentence: "But why don't you take us back to, like, when you started in the trade?",
      words: heard(
        ["the", 2511.9],
        ["trade.", 2513.29],
        ["But", 2513.6],
        ["why", 2513.8],
        ["don't", 2514.0],
        ["you", 2514.1],
      ),
      silence: quiet(),
    })
    assert.deepEqual([late.at, late.how], [2513.16, "apple"])
  })

  it("without a pause, never starts the cut before Apple's end of the sentence before", () => {
    const s = placed({
      edge: "start",
      near: 1876.83,
      sentenceEdge: 1876.58,
      sentence: "Their oven is great but it only runs on propane.",
      words: heard(
        ["it", 1875.7],
        ["only", 1875.9],
        ["runs", 1876.1],
        ["on", 1876.2],
        ["propane.", 1876.39],
        ["Jonah", 1877.2],
        ["just", 1877.4],
      ),
      silence: quiet(),
    })
    assert.deepEqual([s.at, s.how], [1876.58, "apple"])
  })

  it("rejects a misplaced sentence even when Apple's edge would pull it back near", () => {
    const s = placeSponsorSeam({
      edge: "start",
      near: 1876.83,
      sentenceEdge: 1876.58,
      sentence: "Their oven is great but it only runs on propane.",
      words: heard(
        ["it", 1870.7],
        ["only", 1870.9],
        ["runs", 1871.1],
        ["on", 1871.2],
        ["propane.", 1871.39],
        ["Jonah", 1872.2],
        ["just", 1872.4],
      ),
      silence: quiet(),
    })
    assert.equal(s.at, null)
    assert.match(s.reason, /more than/)
  })

  it("trusts a measured pause over Apple's sentence edge", () => {
    const s = placed({
      edge: "start",
      near: 1790.27,
      sentenceEdge: 1790.02,
      sentence: "And so keeping a tidy counter becomes really, really important.",
      words: heard(
        ["becomes", 1787.5],
        ["really,", 1787.9],
        ["really", 1788.2],
        ["important.", 1789.0],
        ["This", 1789.5],
        ["season's", 1789.9],
      ),
      silence: quiet([1789.05, 1789.3]),
    })
    assert.equal(s.how, "silence")
    assert.equal(s.level, "-38dB")
    assert.ok(s.at < 1789.3, `${s.at}`)
  })

  it("finds the sentence before when whisper misheard its last word", () => {
    const words = heard(
      ["but", 1875.6],
      ["it", 1875.7],
      ["only", 1875.9],
      ["runs", 1876.1],
      ["on", 1876.2],
      ["profane,", 1876.39],
      ["so.", 1876.7],
      ["Jonah", 1877.2],
      ["just", 1877.4],
    )
    const s = placeSponsorSeam({
      edge: "start",
      near: 1876.83,
      sentence: "Their oven is great but it only runs on propane.",
      words,
      silence: quiet(),
    })
    assert.equal(s.at, 1876.39)
    assert.deepEqual(s.between, ["profane,", "so."])
  })

  it("takes the occurrence nearest Apple's edge when the sentence's words come twice", () => {
    const words = heard(
      ["Yeah,", 1843.9],
      ["definitely.", 1844.4],
      ["Definitely.", 1846.6],
      ["This", 1847.0],
      ["season's", 1847.4],
      ["supporting", 1847.9],
    )
    const s = placed({ edge: "start", near: 1846.95, sentence: "Definitely.", words, silence: quiet() })
    assert.deepEqual(s.between, ["Definitely.", "This"])
  })

  it("stays on Apple when whisper did not hear the sentence", () => {
    const words = heard(["This", 10.5], ["season's", 11], ["sponsor", 11.5])
    const s = placeSponsorSeam({
      edge: "start",
      near: 10.2,
      sentence: "It is really important.",
      words,
      silence: quiet(),
    })
    assert.equal(s.at, null)
    assert.match(s.reason, /did not recognize/)
  })

  it("stays on Apple when the sentence is the first word whisper heard, with nothing to put the seam after", () => {
    const words = heard(["So", 521.8], ["let's", 522.0], ["talk", 522.2])
    const s = placeSponsorSeam({
      edge: "end",
      near: 521.31,
      sentence: "So let's talk about it.",
      words,
      silence: quiet(),
    })
    assert.equal(s.at, null)
  })

  it(`stays on Apple when the seam would move more than ${SPONSOR_LIMITS.maxSeamShiftSeconds}s`, () => {
    const words = heard(
      ["a", 444.2],
      ["few", 444.5],
      ["weeks", 445.0],
      ["ago.", 445.5],
      ["This", 446.0],
      ["episode", 446.5],
    )
    const s = placeSponsorSeam({ edge: "start", near: 451.35, sentence: "A few weeks ago.", words, silence: quiet() })
    assert.equal(s.at, null)
    assert.match(s.reason, /more than/)
  })
})

describe("sentencesInRows", () => {
  it("holds for a segment found on these captions and not once lines have moved", () => {
    assert.equal(sentencesInRows(sponsor, rows), true)
    assert.equal(sentencesInRows({ ...sponsor, afterLine: 4 }, rows), false)
    assert.equal(sentencesInRows({ ...sponsor, beforeLine: null, beforeText: null }, rows), true)
  })
})

describe("planSponsorCuts with moveSeam", () => {
  it("moves each edge where moveSeam puts it and records both", () => {
    const asked: SeamRequest[] = []
    const moveSeam = ({ edge, near, sentence, sentenceEdge }) => {
      asked.push({ edge, near, sentence, sentenceEdge })
      return edge === "start"
        ? { at: 451.2, how: "silence", between: ["ago.", "This"], gap: [451.1, 451.9] }
        : { at: null, reason: "x" }
    }
    const [s] = plan([sponsor], { moveSeam })
    assert.deepEqual(asked, [
      { edge: "start", near: 451.35, sentence: sponsor.beforeText, sentenceEdge: 451.1 },
      { edge: "end", near: 521.31, sentence: sponsor.afterText, sentenceEdge: 521.56 },
    ])
    assert.deepEqual(s.cut, [451.2, 521.31])
    assert.deepEqual(s.join!.cut, [451.2, 521.31])
    assert.deepEqual(s.delivered, [451.2, 521.31])
    assert.deepEqual(s.seams, [
      { edge: "start", apple: 451.35, at: 451.2, how: "silence", between: ["ago.", "This"], gap: [451.1, 451.9] },
      { edge: "end", apple: 521.31, at: null, reason: "x" },
    ])
  })

  it("still refuses a moved cut whose sentence after would end inside it", () => {
    const [s] = plan([sponsor], { moveSeam: ({ edge, near }) => ({ at: edge === "end" ? 546 : near }) })
    assert.equal(s.cut, null)
  })
})

describe("appleSentencesOutside", () => {
  it("treats a skip without an end as running to the end of the episode", () => {
    const sentences = [
      { start: 10, end: 12, text: "Kept." },
      { start: 900, end: 905, text: "Visit acme.com." },
    ]
    assert.deepEqual(
      appleSentencesOutside(sentences, [[100, null]]).map(s => s.text),
      ["Kept."],
    )
  })

  it("leaves out Apple's sentences inside a cut read, so the cut does not look like missing captions", () => {
    const sentences = [
      { start: 440, end: 451.1, text: "A few weeks ago." },
      { start: 451.6, end: 470, text: "This episode is brought to you by Brightdesk." },
      { start: 521.56, end: 523, text: "So let's talk." },
    ]
    assert.deepEqual(
      appleSentencesOutside(sentences, [[451.1, 521.56]]).map(s => s.text),
      ["A few weeks ago.", "So let's talk."],
    )
  })
})
