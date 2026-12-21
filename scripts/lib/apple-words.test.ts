import assert from "node:assert/strict"
import { describe, it } from "node:test"

import type { WordsFile } from "./ad-cuts.ts"
import { REOPEN_LEAD_MS, appleFill, writesAnything } from "./apple-words.ts"
import { retimeCaptions } from "./retime-captions.ts"
import { secondsToTimestamp } from "./vtt-to-sentences.ts"
import { appleByRow, wordTimesFile } from "./word-times.ts"

type WordsFixture = WordsFile & Required<Pick<WordsFile, "words">>

const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
const said = (texts, start, step = 0.5) => texts.map((text, i) => ({ text, start: start + i * step }))

const rows = [
  row(0, 2, "Spans pile up."),
  row(2, 5, "You cannot do anything meaningful."),
  row(5, 7, "Then we moved on."),
]
const apple = [
  ...said(["Spans", "pile", "up."], 0.2),
  ...said(["You", "cannot", "do", "anything", "meaningful."], 2),
  ...said(["Then", "we", "moved", "on."], 5),
]

describe("appleFill", () => {
  it("times a line whisper left untimed from Apple's words, and marks it", () => {
    const file = { words: { "Spans pile up.": [0, 300, 600], "Then we moved on.": [0, 400, 800, 1200] } }
    const result = appleFill({ rows, file, served: apple })

    assert.equal(result.ok, true)
    assert.deepEqual(result.filled, [1])
    assert.deepEqual(result.perRow[1], [0, 500, 1000, 1500, 2000])
    assert.deepEqual(result.fromApple, [false, true, false])
  })

  it("never replaces whisper's times on a line whose first word has a length of its own", () => {
    const file = { words: { "Spans pile up.": [0, 300, 600], "Then we moved on.": [0, 400, 800, 1200] } }
    const result = appleFill({ rows, file, served: apple })

    assert.deepEqual(result.perRow[0], [0, 300, 600])
    assert.deepEqual(result.perRow[2], [0, 400, 800, 1200])
  })

  it("keeps the lines an earlier run timed from Apple marked", () => {
    const file = {
      words: { "Spans pile up.": [0, 300, 600], "You cannot do anything meaningful.": [0, 500, 1000, 1500, 2000] },
      apple: { "You cannot do anything meaningful.": true },
    }
    const result = appleFill({ rows, file, served: apple })

    assert.deepEqual(result.filled, [2])
    assert.deepEqual(result.fromApple, [false, true, true])
  })

  it("fills only the occurrence of a repeated line that whisper missed, and marks that one", () => {
    const twice = [
      row(0, 2, "Spans pile up."),
      row(2, 3, "Yeah."),
      row(3, 6, "You cannot do anything meaningful."),
      row(6, 7, "Yeah."),
      row(7, 9, "Then we moved on."),
    ]
    const served = [
      ...said(["Spans", "pile", "up."], 0),
      ...said(["Yeah."], 2.2),
      ...said(["You", "cannot", "do", "anything", "meaningful."], 3),
      ...said(["Yeah."], 6.3),
      ...said(["Then", "we", "moved", "on."], 7),
    ]
    const file = {
      words: {
        "Spans pile up.": [0, 500, 1000],
        "You cannot do anything meaningful.": [0, 500, 1000, 1500, 2000],
        "Then we moved on.": [0, 500, 1000, 1500],
      },
      repeats: { "Yeah.": [[100], null] },
    }
    const result = appleFill({ rows: twice, file, served })

    assert.deepEqual(result.filled, [3])
    assert.deepEqual(result.perRow[1], [100])
    const written = wordTimesFile(twice, result.perRow, file, result.fromApple)
    assert.deepEqual(written.repeats, { "Yeah.": [[100], [300]] })
    assert.deepEqual(written.apple, { "Yeah.": [1] })
    assert.deepEqual(appleByRow(twice, written), [false, false, false, true, false])
  })

  it("leaves a line untimed when Apple squeezed its words into almost no time (Google is cooking…, L839)", () => {
    const squeezed = [row(0, 2, "Spans pile up."), row(2, 5, "Holy moly."), row(5, 7, "Then we moved on.")]
    const file = { words: { "Spans pile up.": [0, 300, 600], "Then we moved on.": [0, 400, 800, 1200] } }
    const served = [
      ...said(["Spans", "pile", "up."], 0.2),
      { text: "Holy", start: 4.9 },
      { text: "moly.", start: 5.001 },
      ...said(["Then", "we", "moved", "on."], 5.002, 0.001),
    ]
    const result = appleFill({ rows: squeezed, file, served })

    assert.equal(result.ok, true)
    assert.deepEqual(result.filled, [])
    assert.equal(result.perRow[1], null)
    assert.deepEqual(result.fromApple, [false, false, false])
  })

  it("fills nothing when Apple's words do not cover the episode", () => {
    const result = appleFill({ rows, file: { words: {} }, served: said(["Something", "else", "entirely."], 0) })

    assert.equal(result.ok, false)
    assert.deepEqual(result.filled, [])
    assert.deepEqual(result.perRow, [null, null, null])
  })

  describe("a line whose first word whisper left with no length", () => {
    const WOW = "Wow, this is so fascinating."
    const late = (wowAt, { prev = "Spans pile up here.", start = 4 } = {}) => ({
      rows: [row(0, start, "Spans pile up here."), row(start, 8, WOW), row(8, 10, "Then we moved on.")],
      served: [
        ...said(prev.split(" "), 0.2, 0.3),
        { text: "Wow,", start: wowAt },
        ...said(["this", "is", "so", "fascinating."], wowAt + 0.38, 0.18),
        ...said(["Then", "we", "moved", "on."], 8, 0.4),
      ],
    })
    const whisper = (first = [0, 300, 600, 900], wow = [0, 0, 60, 180, 480]) => ({
      words: { "Spans pile up here.": first, [WOW]: wow, "Then we moved on.": [0, 400, 800, 1200] },
    })

    it(`takes Apple's times for the whole line when Apple opens it at least ${REOPEN_LEAD_MS}ms earlier`, () => {
      assert.equal(REOPEN_LEAD_MS, 200)
      const result = appleFill({ ...late(3.48), file: whisper() })

      assert.equal(result.ok, true)
      assert.deepEqual(result.filled, [])
      assert.deepEqual(result.perRow[1], [-520, -140, 40, 220, 400])
      assert.deepEqual(result.fromApple, [false, true, false])
      assert.deepEqual(result.reopened, [
        { index: 1, leadMs: 520, partial: false, stillTogether: false, laterShiftMs: 80 },
      ])
    })

    it("leaves it when Apple opens it less than that earlier, or later", () => {
      for (const wowAt of [3.9, 4.3]) {
        const result = appleFill({ ...late(wowAt), file: whisper() })
        assert.deepEqual(result.reopened, [])
        assert.deepEqual(result.perRow[1], [0, 0, 60, 180, 480])
        assert.deepEqual(result.fromApple, [false, false, false])
      }
    })

    it("leaves it when the line before's last word did not match Apple", () => {
      const result = appleFill({ ...late(3.48, { prev: "Spans pile up there." }), file: whisper() })

      assert.deepEqual(result.reopened, [])
    })

    it("measures from the same start before retiming, when whisper's first word sits after it", () => {
      const night = late(3.48, { start: 3 })
      const result = appleFill({ ...night, file: whisper(undefined, [1100, 1100, 1160, 1280, 1580]) })

      assert.deepEqual(result.perRow[1], [480, 860, 1040, 1220, 1400])
      assert.equal(result.reopened[0].leadMs, 620)

      const prevUnmatched = late(3.48, { start: 3, prev: "Spans pile up there." })
      const held = appleFill({ ...prevUnmatched, file: whisper(undefined, [1100, 1100, 1160, 1280, 1580]) })
      assert.deepEqual(held.reopened, [])
    })

    it("leaves it when Apple heard the first word as something else", () => {
      const { rows, served } = late(3.0)
      served[4].text = "Oh,"
      for (const k of [5, 6, 7, 8]) served[k].start -= 0.2
      const result = appleFill({ rows, served, file: whisper() })

      assert.deepEqual(result.reopened, [])
    })

    it("leaves it before retiming too, when Apple heard the first word as something else", () => {
      const { rows, served } = late(3.0, { start: 3 })
      served[4].text = "Whoa,"
      const result = appleFill({ rows, served, file: whisper(undefined, [1100, 1100, 1160, 1280, 1580]) })

      assert.deepEqual(result.reopened, [])
      assert.deepEqual(result.perRow[1], [1100, 1100, 1160, 1280, 1580])
    })

    it("leaves it when Apple's first two words share a time too", () => {
      const { rows, served } = late(3.48)
      served[5].start = 3.48
      const result = appleFill({ rows, served, file: whisper() })

      assert.deepEqual(result.reopened, [])
    })

    it("leaves it when Apple would put more words on a shared time than whisper did", () => {
      const { rows, served } = late(3.48)
      for (const k of [6, 7, 8]) served[k].start = 3.9
      const result = appleFill({ rows, served, file: whisper(undefined, [0, 0, 60, 180, 480]) })

      assert.deepEqual(result.reopened, [])
    })

    it("leaves a line already timed from Apple, and a line of one word", () => {
      const marked = appleFill({ ...late(3.48), file: { ...whisper(), apple: { [WOW]: true } } })
      assert.deepEqual(marked.reopened, [])

      const one = [row(0, 4, "Spans pile up here."), row(4, 8, "Wow."), row(8, 10, "Then we moved on.")]
      const served = [...said(["Spans", "pile", "up", "here."], 0.2, 0.3), { text: "Wow.", start: 3.48 }]
      const single = appleFill({
        rows: one,
        served: [...served, ...said(["Then", "we", "moved", "on."], 8, 0.4)],
        file: {
          words: { "Spans pile up here.": [0, 300, 600, 900], "Wow.": [0], "Then we moved on.": [0, 400, 800, 1200] },
        },
      })
      assert.deepEqual(single.reopened, [])
    })

    it("marks the occurrence it reopened when the line is said more than once", () => {
      const rows = [
        row(0, 2, "Yeah."),
        row(2, 4, "Spans pile up here."),
        row(4, 6, "Yeah."),
        row(6, 9, "Spans pile up here."),
        row(9, 12, "Then we moved on."),
      ]
      const served = [
        { text: "Yeah.", start: 0.2 },
        ...said(["Spans", "pile", "up", "here."], 2.1, 0.3),
        { text: "Yeah.", start: 4.2 },
        ...said(["Spans", "pile", "up", "here."], 5.4, 0.4),
        ...said(["Then", "we", "moved", "on."], 9, 0.4),
      ]
      const file = {
        words: { "Then we moved on.": [0, 400, 800, 1200] },
        repeats: {
          "Yeah.": [[200], [200]],
          "Spans pile up here.": [
            [100, 400, 700, 1000],
            [0, 0, 200, 600],
          ],
        },
      }
      const result = appleFill({ rows, served, file })

      assert.deepEqual(
        result.reopened.map(r => r.index),
        [3],
      )
      assert.deepEqual(result.perRow[3], [-600, -200, 200, 600])
      const written = wordTimesFile(rows, result.perRow, file, result.fromApple)
      assert.deepEqual(written.apple, { "Spans pile up here.": [1] })
      assert.deepEqual(appleByRow(rows, written), [false, false, false, true, false])
    })

    it("reopens two lines in a row", () => {
      const rows = [
        row(0, 4, "Spans pile up here."),
        row(4, 8, WOW),
        row(8, 10, "Then we moved on."),
        row(10, 12, "Stop."),
      ]
      const served = [
        ...said(["Spans", "pile", "up", "here."], 0.2, 0.3),
        ...said(["Wow,", "this", "is", "so", "fascinating."], 3.4, 0.3),
        ...said(["Then", "we", "moved", "on."], 7.5, 0.3),
        { text: "Stop.", start: 10 },
      ]
      const file = {
        words: {
          "Spans pile up here.": [0, 300, 600, 900],
          [WOW]: [0, 0, 60, 180, 480],
          "Then we moved on.": [0, 0, 400, 800],
          "Stop.": [0],
        },
      }
      const result = appleFill({ rows, served, file })

      assert.deepEqual(
        result.reopened.map(r => [r.index, r.leadMs, r.partial]),
        [
          [1, 600, false],
          [2, 500, false],
        ],
      )
    })

    it("reopens nothing when Apple's words do not cover the episode", () => {
      const { rows } = late(3.48)
      const result = appleFill({ rows, served: said(["Something", "else", "entirely."], 0), file: whisper() })

      assert.equal(result.ok, false)
      assert.deepEqual(result.reopened, [])
    })

    it("says when the floor after the line before's last word held the new start back", () => {
      const partly = appleFill({ ...late(3.48), file: whisper([0, 300, 600, 3300]) })
      assert.deepEqual(
        partly.reopened.map(r => [r.partial, r.stillTogether]),
        [[true, false]],
      )

      const together = appleFill({ ...late(3.48), file: whisper([0, 300, 600, 3700]) })
      assert.deepEqual(
        together.reopened.map(r => [r.partial, r.stillTogether]),
        [[true, true]],
      )
    })

    it("finds nothing more on a second run", () => {
      const first = appleFill({ ...late(3.48), file: whisper() })
      const { rows, served } = late(3.48)
      const written = wordTimesFile(rows, first.perRow, whisper(), first.fromApple)
      const second = appleFill({ rows, served, file: written })

      assert.deepEqual(second.reopened, [])
      assert.deepEqual(second.perRow, first.perRow)
    })
  })

  describe("a line whose last words whisper put on one time", () => {
    const apple = spec =>
      spec
        .split(" ")
        .map(w => w.split("@"))
        .map(([text, at]) => {
          const [start, end] = at.split("-").map(Number)
          return { text, start, end }
        })

    const current = () => {
      const POINTS = "We have different cooling times in the bakery."
      const NEXT = "And so I'm wondering, how did you get started?"
      return {
        POINTS,
        rows: [row(2443.78, 2447, POINTS), row(2447, 2451.5, NEXT)],
        served: apple(
          "We@2444.000-2444.080 have@2444.080-2444.240 different@2444.240-2444.440 cooling@2444.440-2444.920 " +
            "times@2444.920-2445.160 in@2445.160-2445.220 the@2445.220-2445.300 bakery.@2445.300-2446.400 " +
            "And@2447.440-2447.620 so,@2447.620-2447.940 I'm@2448.220-2448.420 wondering,@2448.420-2449.040 " +
            "how@2449.280-2449.600 did@2449.600-2449.840 you@2449.840-2450.080 get@2450.080-2450.380 started?@2450.380-2451.320",
        ),
        file: {
          words: {
            [POINTS]: [0, 300, 420, 640, 1020, 1020, 1020, 1020],
            [NEXT]: [0, 600, 800, 1380, 1980, 2520, 2780, 3000, 3360],
          },
        } as WordsFixture,
      }
    }

    it(`takes Apple's times for those words when Apple heard the last one at least ${REOPEN_LEAD_MS}ms later`, () => {
      const result = appleFill(current())

      assert.equal(result.ok, true)
      assert.deepEqual(result.perRow[0], [0, 300, 420, 640, 1140, 1380, 1440, 1520])
      assert.deepEqual(result.fromApple, [true, false])
      assert.deepEqual(result.closed, [{ index: 0, words: 4, lastShiftMs: 500 }])
    })

    it("keeps the last word clear of where Apple opens the next line, so that line is not pushed late", () => {
      const FEELING = "There's so much comfort in just like making the thing that you're craving at night."
      const SWEAR = "I promise you, truly."
      const rows = [row(1329.5, 1333.88, FEELING), row(1333.88, 1335.5, SWEAR)]
      const served = apple(
        "There's@1329.740-1329.980 so@1329.980-1330.060 much@1330.060-1330.220 comfort@1330.220-1330.420 in@1330.420-1330.540 " +
          "just@1330.540-1330.760 like@1330.760-1331.180 making@1331.180-1331.480 the@1331.480-1331.620 thing@1331.620-1331.860 " +
          "that@1331.860-1332.020 you're@1332.020-1332.180 craving@1332.180-1332.580 at@1332.580-1332.740 night.@1334.240-1334.380 " +
          "I@1334.380-1334.540 promise@1334.540-1334.900 you@1334.900-1335.020 truly@1335.020-1335.460",
      )
      const file = {
        words: {
          [FEELING]: [0, 480, 580, 700, 900, 1020, 1320, 1560, 1940, 2100, 2320, 2500, 2680, 2680, 2680],
          [SWEAR]: [0, 600, 940, 1120],
        },
      }
      const result = appleFill({ rows, served, file })

      assert.deepEqual(result.perRow[0].slice(-3), [2680, 3080, 4680])
      const retimed = retimeCaptions(rows, result.perRow)
      assert.equal(retimed.sentences[1].startTime, "00:22:14.380")
      assert.notEqual(retimed.offsets[1]![0], retimed.offsets[1]![1])
    })

    it("spreads a word Apple heard differently over what Apple heard there", () => {
      const UPLOAD =
        "What sparked version four at the start was actually dishes like CrumbCake from Nell Harper's team."
      const STARTED = "Started to use version in the back office."
      const rows = [row(1550.96, 1562.18, UPLOAD), row(1562.18, 1565, STARTED)]
      const served = apple(
        "What@1551.340-1551.740 sparked@1551.740-1552.420 Version@1552.420-1552.880 for@1552.880-1553.160 at@1553.160-1553.280 " +
          "the@1553.280-1553.400 start@1553.400-1553.940 was@1553.940-1554.560 actually@1555.460-1556.240 " +
          "dishes@1556.460-1557.040 like@1557.040-1557.400 CrumbCake@1557.400-1558.420 from@1558.780-1559.300 " +
          "Nell@1559.780-1560.200 Harping's@1560.200-1560.640 team@1560.640-1561.100 started@1562.120-1562.720 " +
          "to@1562.720-1562.880 use@1562.880-1563.140 Version@1563.140-1563.560 in@1563.560-1563.700 the@1563.700-1563.840 " +
          "back@1563.840-1564.080 office,@1564.080-1564.320",
      )
      const file = {
        words: {
          [UPLOAD]: [0, 740, 1340, 1720, 2100, 2320, 2400, 2780, 4320, 5380, 5980, 5980, 5980, 5980, 5980, 5980],
          [STARTED]: [0, 280, 620, 900, 1220, 1480, 1480, 1480],
        },
      }
      const result = appleFill({ rows, served, file })

      assert.deepEqual(result.perRow[0].slice(-7), [5380, 6080, 6440, 7820, 8820, 9240, 9680])
    })

    it("spreads several of our words evenly over the words Apple heard in their place", () => {
      const s = current()
      s.served.splice(5, 3, ...apple("in@2445.160-2445.220 da@2445.220-2445.300 bakery@2445.300-2445.700"))
      const text = "We have different cooling times in thee bay curry."
      s.rows[0].text = text
      s.file.words[text] = [0, 300, 420, 640, 1020, 1020, 1020, 1020, 1020]
      const result = appleFill(s)

      assert.deepEqual(result.perRow[0], [0, 300, 420, 640, 1140, 1380, 1440, 1600, 1760])
    })

    it("leaves the line when Apple heard two or more words more than several of ours there", () => {
      const s = current()
      s.served.splice(
        6,
        2,
        ...apple("this@2445.220-2445.300 whole@2445.300-2445.400 big@2445.400-2445.500 bakery.@2445.500-2446.400"),
      )
      const text = "We have different cooling times in thee bakeree."
      s.rows[0].text = text
      s.file.words[text] = [0, 300, 420, 640, 1020, 1020, 1020, 1020]
      const result = appleFill(s)

      assert.deepEqual(result.closed, [])
      assert.deepEqual(result.perRow[0], [0, 300, 420, 640, 1020, 1020, 1020, 1020])

      const one = "We have different cooling times in bakeree."
      s.rows[0].text = one
      s.file.words[one] = [0, 300, 420, 640, 1020, 1020, 1020]
      assert.deepEqual(
        appleFill(s).perRow[0],
        [0, 300, 420, 640, 1140, 1380, 1440],
        "one word of ours takes where Apple's first word there starts",
      )
    })

    it("leaves the line when Apple puts two of those words on one time itself", () => {
      const s = current()
      s.served[6].start = 2445.3
      const result = appleFill(s)

      assert.deepEqual(result.closed, [])
    })

    it("leaves the line when Apple heard nothing where one of those words is", () => {
      const s = current()
      s.served.splice(6, 1)
      const result = appleFill(s)

      assert.deepEqual(result.closed, [])
      assert.deepEqual(result.perRow[0], [0, 300, 420, 640, 1020, 1020, 1020, 1020])
      assert.deepEqual(result.fromApple, [false, false])
    })

    it(`leaves it when Apple's last word is less than ${REOPEN_LEAD_MS}ms later`, () => {
      const s = current()
      s.file.words[s.POINTS] = [0, 300, 420, 640, 1400, 1400, 1400, 1400]
      assert.deepEqual(appleFill(s).closed, [])
    })

    it("leaves it when the word before those did not match Apple, or no word comes before them", () => {
      const s = current()
      s.served[3].text = "coolings"
      assert.deepEqual(appleFill(s).closed, [])

      const all = current()
      all.file.words[all.POINTS] = [1020, 1020, 1020, 1020, 1020, 1020, 1020, 1020]
      assert.deepEqual(appleFill(all).closed, [])
    })

    it("leaves it when Apple puts those words on one time too", () => {
      const s = current()
      for (const k of [4, 5, 6, 7]) s.served[k].start = 2445.3
      assert.deepEqual(appleFill(s).closed, [])
    })

    it("leaves it when the next line would then have to start at or after whisper's second word there", () => {
      const s = current()
      s.rows[0].endTime = "00:40:45.300"
      s.rows[1].startTime = "00:40:45.300"
      s.file.words["And so I'm wondering, how did you get started?"] = [
        0, 200, 2140, 2720, 3320, 3860, 4120, 4340, 4700,
      ]
      const result = appleFill(s)

      assert.deepEqual(result.closed, [])
      assert.deepEqual(result.perRow[0], [0, 300, 420, 640, 1020, 1020, 1020, 1020])

      s.file.words["And so I'm wondering, how did you get started?"] = [
        0, 260, 2140, 2720, 3320, 3860, 4120, 4340, 4700,
      ]
      assert.deepEqual(
        appleFill(s).closed.map(c => c.index),
        [0],
      )

      s.file.words["And so I'm wondering, how did you get started?"] = [0, 0, 2140, 2720, 3320, 3860, 4120, 4340, 4700]
      assert.deepEqual(
        appleFill(s).closed.map(c => c.index),
        [0],
        "a next line whose first two words already share a time loses nothing",
      )
    })

    it("caps at where the next line now starts when Apple did not hear its first word", () => {
      const s = current()
      s.served[8].text = "Um"
      s.served[9].text = "Ann"
      s.rows[1].startTime = "00:40:45.380"
      const result = appleFill(s)

      assert.deepEqual(result.perRow[0].slice(-4), [1140, 1380, 1400, 1400])
    })

    it("leaves a line already timed from Apple, or opened from Apple in this run", () => {
      const marked = current()
      marked.file.apple = { [marked.POINTS]: true }
      assert.deepEqual(appleFill(marked).closed, [])

      const s = current()
      s.rows.unshift(row(2442.5, 2443.78, "Right."))
      s.served.unshift(...apple("Right.@2442.600-2442.900"))
      s.file.words["Right."] = [100]
      s.file.words[s.POINTS] = [0, 0, 420, 640, 1020, 1020, 1020, 1020]
      for (const k of [1, 2]) s.served[k].start -= 0.6
      const both = appleFill(s)
      assert.deepEqual(
        both.reopened.map(r => r.index),
        [1],
      )
      assert.deepEqual(both.closed, [])
      assert.deepEqual(both.perRow[1], [-380, -300, 460, 660, 1140, 1380, 1440, 1520])
    })

    it("finds nothing more on a second run", () => {
      const s = current()
      const first = appleFill(s)
      const written = wordTimesFile(s.rows, first.perRow, s.file, first.fromApple)
      const second = appleFill({ ...s, file: written })

      assert.deepEqual(second.closed, [])
      assert.deepEqual(second.perRow, first.perRow)
    })
  })

  describe("a line whose middle words whisper put on one time", () => {
    const apple = spec =>
      spec
        .split(" ")
        .map(w => w.split("@"))
        .map(([text, at]) => {
          const [start, end] = at.split("-").map(Number)
          return { text, start, end }
        })

    const RECOGNIZE = "So I got to recognize it early."
    const WHISPER = [0, 200, 400, 400, 400, 3000, 3300]
    const recognize = ({
      heard,
      whisper = WHISPER,
      next = "Then@14.000-14.300 we@14.300-14.600",
    }: { heard?: string; whisper?: number[]; next?: string } = {}) => ({
      rows: [row(9, 10, "Spans pile up here."), row(10, 14, RECOGNIZE), row(14, 16, "Then we moved on.")],
      served: apple(
        "Spans@9.000-9.200 pile@9.200-9.400 up@9.400-9.600 here.@9.600-9.900 " +
          (heard ?? "So@10.000-10.200 I@10.200-10.420 got@10.420-10.600 to@10.600-12.000 recognize@12.000-13.000 ") +
          "it@13.000-13.300 early.@13.300-13.900 " +
          `${next} moved@14.600-15.000 on.@15.000-15.500`,
      ),
      file: {
        words: {
          "Spans pile up here.": [0, 200, 400, 600],
          [RECOGNIZE]: whisper,
          "Then we moved on.": [0, 300, 600, 1000],
        },
      } as WordsFixture,
    })

    it("takes Apple's times for those words, between the words either side", () => {
      const SHOOTER =
        "I made a top-down racer in the style of like Pinball or Paddles where you're chasing ducks with a joystick."
      const ARDUINO =
        "But the coolest part I did is like close to Nia, I took an Elfboard and wired an oscillator to it and then connected a buzzer to that oscillator."
      const SEQUENCER = "And then I built a looper and kind of live practice app."
      const rows = [row(801.94, 810.26, SHOOTER), row(810.26, 821.38, ARDUINO), row(821.38, 827.6, SEQUENCER)]
      const served = apple(
        "I@801.960-802.120 made@802.120-802.420 a@803.680-803.820 top-down@803.820-804.520 racer@804.520-804.960 " +
          "in@804.960-805.080 the@805.080-805.180 style@805.180-805.440 of@805.440-805.740 Pinball@805.740-806.420 " +
          "or@806.420-806.680 Paddles,@806.680-807.200 where@807.680-807.980 you're@807.980-808.180 chasing@808.180-808.520 " +
          "ducks@808.520-809.120 with@809.400-809.600 a@809.600-809.680 joystick.@809.680-810.360 But@810.540-810.660 " +
          "the@810.740-810.940 coolest@810.940-811.160 part@811.160-811.320 I@811.320-811.440 did@811.440-811.620 " +
          "is,@811.620-811.940 close@812.060-812.420 to@812.420-812.620 Nia,@812.620-812.940 I@812.940-813.080 " +
          "took@813.080-813.360 an@814.040-814.340 Elfboard@814.340-815.480 and@815.920-816.500 wired@816.500-817.060 " +
          "an@817.340-817.620 oscillator@817.620-818.260 to@818.260-818.420 it,@818.420-818.820 and@818.860-819.020 " +
          "then@819.020-819.220 connected@819.220-819.620 a@819.620-819.700 buzzer@819.700-820.160 to@820.160-820.260 " +
          "that@820.260-820.460 oscillator.@820.460-821.240 Then@821.380-821.580 I@821.580-821.720 built@821.720-822.040 " +
          "a@822.040-822.360 looper@822.440-823.280 and@823.280-823.760 live@823.760-824.100 " +
          "practice@824.100-824.660 app.@824.660-825.100",
      )
      const whisper = [
        0, 340, 600, 860, 1000, 1120, 1300, 1480, 1920, 2040, 2260, 2680, 2740, 2740, 2740, 2740, 2740, 7140, 7260,
        7700, 8080, 8340, 8720, 8840, 9260, 9420, 9800, 9980, 10520,
      ]
      const file = {
        words: {
          [SHOOTER]: [
            0, 120, 420, 420, 2420, 2820, 3120, 3220, 3400, 3580, 3740, 4340, 4640, 5780, 5960, 6180, 6460, 7400, 7580,
            7720,
          ],
          [ARDUINO]: whisper,
          [SEQUENCER]: [0, 20, 120, 260, 540, 1020, 1620, 2020, 2180, 2320, 2600, 3100],
        },
      }
      const result = appleFill({ rows, served, file })

      assert.equal(result.ok, true)
      assert.deepEqual(result.perRow[1].slice(11, 18), [2680, 2820, 3780, 4080, 5660, 6240, 7140])
      assert.deepEqual(result.perRow[1].slice(0, 11), whisper.slice(0, 11))
      assert.deepEqual(result.perRow[1].slice(17), whisper.slice(17))
      assert.deepEqual(result.split, [{ index: 1, runs: 1, words: 5, spreadMs: 3420 }])
      assert.deepEqual(result.fromApple, [false, false, false])
      assert.deepEqual(result.closed, [])
    })

    it("follows Apple when its words there are far apart", () => {
      const CONCEPT =
        "And this is a lesson I got to learn my very first as an apprentice, actually, in 2009 at a bakery called Hearth, which is somewhat of an unusual bakery around hiring."
      const TRADE = "And it's kind of when I found the rhythm."
      const rows = [row(719.36, 720.26, "Yeah."), row(720.26, 734.5, CONCEPT), row(734.5, 737.12, TRADE)]
      const served = apple(
        "Yeah.@719.320-719.760 And@720.240-720.420 this@720.420-720.560 is@720.560-720.680 a@720.680-720.780 " +
          "lesson@720.780-721.120 I@721.120-721.240 got@721.240-721.380 to@721.380-721.940 learn@724.040-725.040 " +
          "my@725.060-725.300 very@725.300-725.640 first@725.640-726.280 as@726.420-726.600 an@726.600-726.720 " +
          "apprentice,@726.720-727.100 actually,@727.100-727.720 in@727.740-727.920 2009@727.920-729.060 at@729.760-729.920 " +
          "a@729.920-730.020 bakery@730.020-730.260 called@730.260-730.480 Hearth,@730.480-731.100 which@731.640-731.860 " +
          "is@731.860-732.180 somewhat@732.260-732.600 of@732.600-732.680 an@732.680-732.820 unusual@732.820-733.240 " +
          "bakery@733.240-733.580 around@733.580-734.140 hiring.@734.140-734.640 And@734.640-735.020 " +
          "it's@735.060-735.220 kind@735.220-735.360 of@735.360-735.460 when@735.460-735.620 I@735.620-735.700 " +
          "found@735.700-735.900 to@735.900-735.980 rhythm.@735.980-736.560",
      )
      const whisper = [
        0, 140, 300, 420, 520, 780, 940, 940, 940, 4760, 4980, 5260, 5740, 6340, 6460, 6800, 7180, 7860, 9060, 9660,
        9740, 9960, 10280, 11040, 11580, 11860, 12260, 12420, 12540, 12880, 13260, 13660,
      ]
      const file = {
        words: { "Yeah.": [0], [CONCEPT]: whisper, [TRADE]: [0, 300, 720, 860, 900, 1100, 1200, 1400, 1480] },
      }
      const result = appleFill({ rows, served, file })

      assert.deepEqual(result.perRow[1].slice(5, 10), [780, 980, 1120, 3780, 4760])
      assert.deepEqual(result.split, [{ index: 1, runs: 1, words: 3, spreadMs: 2800 }])
    })

    it("leaves the line's first and last words where whisper put them, and does not mark it", () => {
      const result = appleFill(recognize())

      assert.deepEqual(result.perRow[1], [0, 200, 420, 600, 2000, 3000, 3300])
      assert.deepEqual(result.split, [{ index: 1, runs: 1, words: 3, spreadMs: 1580 }])
      assert.deepEqual(result.fromApple, [false, false, false])
    })

    it("leaves it when the word before those did not match Apple", () => {
      const s = recognize({
        heard: "So@10.000-10.200 Ay@10.200-10.420 got@10.420-10.600 to@10.600-12.000 recognize@12.000-13.000 ",
      })
      const result = appleFill(s)

      assert.deepEqual(result.split, [])
      assert.deepEqual(result.perRow[1], WHISPER)
    })

    it("leaves it when Apple heard nothing where one of those words is", () => {
      const s = recognize({ heard: "So@10.000-10.200 I@10.200-10.420 got@10.420-10.600 recognize@12.000-13.000 " })
      assert.deepEqual(appleFill(s).split, [])
    })

    it("leaves it when nothing after those words matched Apple, up to the next line's first word", () => {
      const HERE = "Spans pile up here, so I got to recognize it."
      const result = appleFill({
        rows: [row(9, 10, "Right."), row(10, 14, HERE), row(14, 16, "Then we moved on.")],
        served: apple(
          "Right.@9.200-9.600 Spans@10.000-10.200 pile@10.200-10.400 up@10.400-10.600 here,@10.600-10.800 " +
            "so@10.800-11.000 I@11.000-11.200 got@11.200-11.400 two@11.400-12.000 wreck@12.000-13.000 at@13.000-13.500 " +
            "Than@14.000-14.300 we@14.300-14.600 moved@14.600-15.000 on.@15.000-15.500",
        ),
        file: {
          words: {
            "Right.": [200],
            [HERE]: [0, 200, 400, 600, 800, 1000, 1200, 1200, 1200, 3000],
            "Then we moved on.": [0, 300, 600, 1000],
          },
        },
      })
      assert.equal(result.ok, true)
      assert.deepEqual(result.split, [])
    })

    it("leaves it when Apple heard two or more words more than several of ours there", () => {
      const s = recognize({
        heard:
          "So@10.000-10.200 I@10.200-10.420 got@10.420-10.600 two@10.600-11.000 wreck@11.000-11.500 a@11.500-12.000 nice@12.000-13.000 ",
      })
      assert.deepEqual(appleFill(s).split, [])
    })

    it("leaves it when Apple puts two of those words on one time itself, which also leaves two sharing a time", () => {
      const s = recognize({
        heard: "So@10.000-10.200 I@10.200-10.420 got@10.420-10.600 to@10.600-10.600 recognize@10.600-13.000 ",
      })
      assert.deepEqual(appleFill(s).split, [])
    })

    it(`leaves it when those words would spread over less than ${REOPEN_LEAD_MS}ms`, () => {
      const s = recognize({
        heard: "So@10.000-10.200 I@10.200-10.420 got@10.420-10.500 to@10.500-10.600 recognize@10.600-13.000 ",
      })
      assert.deepEqual(appleFill(s).split, [])
    })

    it("leaves it when two words from the word before to the word after would still share a time", () => {
      const early = recognize({
        heard: "So@10.000-10.200 I@10.200-10.200 got@10.200-10.600 to@10.600-12.000 recognize@12.000-13.000 ",
      })
      assert.deepEqual(appleFill(early).split, [])

      const late = recognize({
        heard: "So@10.000-10.200 I@10.200-10.420 got@10.420-10.600 to@10.600-12.000 recognize@13.000-13.000 ",
      })
      assert.deepEqual(appleFill(late).split, [])
    })

    it("leaves a line already timed from Apple", () => {
      const s = recognize()
      s.file.apple = { [RECOGNIZE]: true }
      const result = appleFill(s)

      assert.deepEqual(result.split, [])
      assert.deepEqual(result.perRow[1], WHISPER)
    })

    it("leaves a line timed or reopened from Apple in this run", () => {
      const untimed = recognize()
      delete untimed.file.words[RECOGNIZE]
      const filled = appleFill(untimed)
      assert.deepEqual(filled.filled, [1])
      assert.deepEqual(filled.split, [])

      const opening = recognize({
        heard: "So@9.700-9.900 I@9.900-10.420 got@10.420-10.600 to@10.600-12.000 recognize@12.000-13.000 ",
        whisper: [0, 0, 400, 400, 400, 3000, 3300],
      })
      const reopened = appleFill(opening)
      assert.deepEqual(
        reopened.reopened.map(r => r.index),
        [1],
      )
      assert.deepEqual(reopened.split, [])
    })

    it("splits the middle of a line whose end it closes in the same run", () => {
      const s = recognize({ whisper: [0, 200, 400, 400, 400, 3000, 3000] })
      const result = appleFill(s)

      assert.deepEqual(result.perRow[1], [0, 200, 420, 600, 2000, 3000, 3300])
      assert.deepEqual(
        result.closed.map(c => c.index),
        [1],
      )
      assert.deepEqual(result.split, [{ index: 1, runs: 1, words: 3, spreadMs: 1580 }])
      assert.deepEqual(result.fromApple, [false, true, false])
    })

    it("finds nothing more on a second run", () => {
      const s = recognize()
      const first = appleFill(s)
      const written = wordTimesFile(s.rows, first.perRow, s.file, first.fromApple)
      const second = appleFill({ ...s, file: written })

      assert.deepEqual(second.split, [])
      assert.deepEqual(second.perRow, first.perRow)
    })

    it("counts a line split in the middle as a change worth writing", () => {
      assert.equal(writesAnything({ added: 0, reopened: 0, closed: 0, split: 1 }), true)
      assert.equal(writesAnything({ added: 0, reopened: 0, closed: 0, split: 0 }), false)
    })
  })
})
