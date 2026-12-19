import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  appPosition,
  cuesToVtt,
  nextRestart,
  rawCues,
  rescueDecode,
  runawayOnset,
  sentenceLengthPer10Min,
  stitchRedecode,
} from "./decode-runaway.ts"
import { parseVtt } from "./vtt-to-sentences.ts"

const PROMO_TAIL =
  "in what it took to rebuild a family bakery's name, and what it took to rebuild a family bakery's name, drawing on her years as owner, and a further decade teaching night classes. When you're choosing meals that suit your family, hearing how other parents rethink their weeknights can give you a new idea for your own. That's Table Talk: The Parent Sessions. Follow wherever you get your podcasts."

const freshDecode = `WEBVTT

00:00:00.000 --> 00:00:19.680
 Hi, Dana here. I wanted to remind you that for each episode, we post a printable recipe card.

00:00:19.680 --> 00:00:26.320
 And now a word from our sponsors. They pay for the studio and the groceries, so this episode costs you nothing.

00:00:27.840 --> 00:00:55.680
 Hi, Dana here. I always wonder how other families get dinner on the table, and what they had to change along the way. On the podcast Table Talk: The Parent Sessions, host Lena Brooks talks with busy parents.

00:00:55.680 --> 00:01:17.680
 ${PROMO_TAIL}

00:01:17.680 --> 00:01:19.680
 Dana Whitlow: The ability to stay calm in kitchens can decide if you get dinner out and enjoy your evening.

00:01:19.680 --> 00:01:23.680
 Dana Whitlow: Some who have cooked here for many years, some who have cooked here for many years.

00:01:23.680 --> 00:01:24.680
 Dana Whitlow: Some who have cooked here for many years.

00:01:24.680 --> 00:01:24.680
 Dana Whitlow: Some who have cooked here for many years.

00:01:24.680 --> 00:01:25.680
 Dana Whitlow: Some who have cooked here for many years.
`

const restartFrom7568 = `WEBVTT

00:01:15.680 --> 00:01:29.520
 The ability to stay calm in kitchens and other high-pressure moments can decide if you get dinner out and enjoy your evening.

00:01:29.520 --> 00:01:34.840
 My name is Dana Whitlow and I teach home cooking at the Lakeside Culinary Institute downtown.

00:01:34.840 --> 00:01:40.480
 Welcome to this special Short Order episode of Back Burner at Home: The Podcast.
`

const cue = (start, end, text) => ({ start, end, text })
const vttOf = cues => cuesToVtt(cues)
const runaway = (from, n, prefix = "Owen Pratt: ") =>
  Array.from({ length: n }, (_, i) => cue(from + i, from + i + 1, `${prefix}Line ${i} goes on.`))
const clean = (from, n, label = "clean") =>
  Array.from({ length: n }, (_, i) => cue(from + i * 5, from + i * 5 + 5, `Sentence ${label} ${i} is fine.`))

describe("runawayOnset", () => {
  it("passes a healthy transcript, and finds where one ran away", () => {
    assert.equal(runawayOnset(clean(0, 200)), null)
    const { onset, prefix } = runawayOnset([...clean(0, 4), ...runaway(20.5, 60)])!
    assert.deepEqual([onset, prefix], [20.5, "Owen Pratt: "])
  })

  it("starts at the first prefixed line, not at the most common prefix", () => {
    const cues = [
      ...clean(0, 10),
      cue(50, 51, "Dana Whitlow: The Parent Sessions."),
      ...runaway(51, 6, "Rosa Lindqvist: "),
    ]
    assert.deepEqual(runawayOnset(cues), { onset: 50, prefix: "Rosa Lindqvist: ", count: 6, total: 17 })
  })

  it("ignores a prefix on 10% of lines or fewer", () => {
    assert.equal(runawayOnset([...clean(0, 9), ...runaway(45, 1)]), null)
  })

  it("reads whisper's own output, where each line starts with a space", () => {
    assert.equal(runawayOnset(rawCues(freshDecode))!.onset, 77.68)
  })
})

describe("stitchRedecode", () => {
  const head = [cue(55, 77.68, PROMO_TAIL), cue(77.68, 78.68, "Dana Whitlow: The ability")]
  const after = rest => stitchRedecode(head, rest, 77.68).slice(1)

  it("joins a real restart two seconds early that re-heard nothing", () => {
    const cues = rawCues(freshDecode)
    const out = stitchRedecode(cues, rawCues(restartFrom7568), 77.68)
    assert.deepEqual(out.slice(0, 4), cues.slice(0, 4))
    assert.deepEqual(out[4], {
      start: 77.68,
      end: 89.52,
      text: "The ability to stay calm in kitchens and other high-pressure moments can decide if you get dinner out and enjoy your evening.",
    })
    assert.equal(out.length, 7)
  })

  it("drops the head's last words when the restart heard them again in a line of their own", () => {
    assert.deepEqual(
      after([cue(75.68, 77.5, "Follow wherever you get your podcasts."), cue(77.5, 89, "The ability.")]),
      [cue(77.68, 89, "The ability.")],
    )
  })

  it("drops them from the start of a line that goes on", () => {
    assert.deepEqual(after([cue(75.68, 89, "get your podcasts. The ability to stay calm.")]), [
      cue(77.68, 89, "The ability to stay calm."),
    ])
  })

  it("drops a misheard fragment before the re-heard words", () => {
    assert.deepEqual(after([cue(75.68, 89, "wherever you got your podcasts. The ability.")]), [
      cue(77.68, 89, "The ability."),
    ])
  })

  it("does not take two common words a few words in for an overlap", () => {
    const rest = [cue(75.68, 89, "The ability to stay calm, get your podcasts and more.")]
    assert.deepEqual(after(rest), [cue(77.68, 89, rest[0].text)])
  })

  it("keeps everything when the restart re-heard nothing", () => {
    assert.deepEqual(after([cue(75.68, 89, "The ability to stay calm.")]), [
      cue(77.68, 89, "The ability to stay calm."),
    ])
  })

  it("does not take the head's last words said again later on for an overlap", () => {
    const rest = [
      cue(75.68, 80, "The ability to stay calm in kitchens and other high pressure"),
      cue(80, 85, "moments is what we want. Follow wherever you get your podcasts."),
    ]
    assert.deepEqual(after(rest), [cue(77.68, 80, rest[0].text), rest[1]])
  })

  it("keeps lines in time order with no negative length", () => {
    const out = stitchRedecode(head, [cue(75.68, 76.5, "Hello there."), cue(76.5, 79, "Friend of mine.")], 77.68)
    for (let i = 0; i < out.length; i++) {
      assert.ok(out[i].end >= out[i].start)
      if (i) assert.ok(out[i].start >= out[i - 1].start)
    }
    assert.ok(out.slice(1).every(c => c.start >= 77.68))
  })
})

describe("nextRestart", () => {
  it("restarts two seconds before the onset", () => {
    assert.deepEqual(nextRestart(19.56, []), { offset: 17.56 })
    assert.deepEqual(nextRestart(77.68, []), { offset: 75.68 })
  })

  it("does not restart when that point is at or before the start", () => {
    assert.deepEqual(nextRestart(2, []), { stop: "at-start" })
    assert.deepEqual(nextRestart(1.5, []), { stop: "at-start" })
  })

  it("needs a new onset at least 30 seconds after the last", () => {
    assert.deepEqual(nextRestart(100, [77.68]), { stop: "not-later" })
    assert.deepEqual(nextRestart(107.68, [77.68]), { offset: 105.68 })
  })

  it("stops after two restarts", () => {
    assert.deepEqual(nextRestart(600, [77.68, 300]), { stop: "limit" })
  })
})

describe("rescueDecode", () => {
  const decoder = outputs => {
    const calls: number[] = []
    return {
      calls,
      decode: (offset: number) => {
        calls.push(offset)
        return vttOf(outputs[calls.length - 1](offset))
      },
    }
  }

  it("returns a healthy decode byte for byte and never decodes again", () => {
    const vtt = vttOf(clean(0, 200))
    const d = decoder([])
    assert.deepEqual(rescueDecode({ vtt, decode: d.decode }), { vtt, restarts: [], runaway: null })
    assert.deepEqual(d.calls, [])
  })

  it("rescues with one restart from two seconds before the onset", () => {
    const d = decoder([offset => [cue(offset, offset + 10, "The ability to stay calm."), ...clean(90, 20)]])
    const r = rescueDecode({ vtt: vttOf([...clean(0, 15), ...runaway(77.68, 40)]), decode: d.decode })
    assert.deepEqual(d.calls, [75.68])
    assert.equal(r.runaway, null)
    assert.deepEqual(r.restarts, [{ onset: 77.68, prefix: "Owen Pratt: ", offset: 75.68 }])
    const out = rawCues(r.vtt)
    assert.equal(runawayOnset(out), null)
    assert.deepEqual(out[15], cue(75.68, 85.68, "The ability to stay calm."))
  })

  it("restarts once more when the restart runs away later on", () => {
    const d = decoder([offset => [...clean(offset, 30, "a"), ...runaway(300, 40)], offset => clean(offset, 20, "b")])
    const r = rescueDecode({ vtt: vttOf([...clean(0, 15), ...runaway(77.68, 40)]), decode: d.decode })
    assert.deepEqual(d.calls, [75.68, 298])
    assert.equal(r.runaway, null)
    assert.equal(r.restarts.length, 2)
  })

  it("gives up when the restart runs away again from its first line", () => {
    const d = decoder([offset => runaway(offset, 40)])
    const r = rescueDecode({ vtt: vttOf([...clean(0, 15), ...runaway(77.68, 40)]), decode: d.decode })
    assert.deepEqual(d.calls, [75.68])
    assert.deepEqual(r.runaway, { onset: 75.68, prefix: "Owen Pratt: ", reason: "not-later" })
  })

  it("gives up after two restarts", () => {
    const d = decoder([
      offset => [...clean(offset, 30, "a"), ...runaway(300, 40)],
      offset => [...clean(offset, 30, "b"), ...runaway(600, 40)],
    ])
    const r = rescueDecode({ vtt: vttOf([...clean(0, 15), ...runaway(77.68, 40)]), decode: d.decode })
    assert.deepEqual(d.calls, [75.68, 298])
    assert.deepEqual(r.runaway, { onset: 600, prefix: "Owen Pratt: ", reason: "limit" })
  })

  it("gives up rather than keep a restart that stopped short, which would drop everything after the onset", () => {
    const d = decoder([() => []])
    const vtt = vttOf([...clean(0, 15), ...runaway(77.68, 40)])
    assert.deepEqual(rescueDecode({ vtt, decode: d.decode }), {
      vtt,
      restarts: [],
      runaway: { onset: 77.68, prefix: "Owen Pratt: ", reason: "short", reached: 75 },
    })
  })

  it("writes the joined transcript the way whisper does, so a name said in the episode keeps its colon", () => {
    const d = decoder([offset => [cue(offset, offset + 5, "Rule Number One: never lie."), ...clean(90, 20)]])
    const r = rescueDecode({ vtt: vttOf([...clean(0, 15), ...runaway(77.68, 40)]), decode: d.decode })
    assert.match(r.vtt, /\n Sentence clean 0 is fine\./)
    assert.ok(parseVtt(r.vtt).some(c => c.text === "Rule Number One: never lie."))
  })

  it("gives up without decoding again when the onset is in the first two seconds", () => {
    const d = decoder([])
    const vtt = vttOf([cue(0, 1.5, "Hello."), ...runaway(1.5, 40)])
    assert.deepEqual(rescueDecode({ vtt, decode: d.decode }), {
      vtt,
      restarts: [],
      runaway: { onset: 1.5, prefix: "Owen Pratt: ", reason: "at-start" },
    })
    assert.deepEqual(d.calls, [])
  })
})

describe("appPosition", () => {
  const rows = [
    ["00:00:00.000", "The ability to stay calm."],
    ["00:00:12.000", "My name is Dana Whitlow."],
    ["00:10:00.000", "So when you walk into the kitchen."],
    ["00:10:20.000", "You set the pace."],
  ].map(([startTime, text]) => ({ startTime, endTime: startTime, text }))

  it("names the first line after a cut head when the onset falls inside it", () => {
    assert.deepEqual(appPosition(77.68, [[0, 77.8]], rows), {
      inCut: "head",
      line: 1,
      startTime: "00:00:00.000",
      text: "The ability to stay calm.",
    })
  })

  it("names the line playing at the onset on the trimmed timeline", () => {
    assert.deepEqual(
      appPosition(
        700,
        [
          [0, 77.8],
          [300, 320],
        ],
        rows,
      ),
      {
        inCut: null,
        line: 3,
        startTime: "00:10:00.000",
        text: "So when you walk into the kitchen.",
      },
    )
  })

  it("tells an ad cut from the head", () => {
    assert.equal(
      appPosition(
        310,
        [
          [0, 77.8],
          [300, 320],
        ],
        rows,
      ).inCut,
      "ad",
    )
  })
})

describe("sentenceLengthPer10Min", () => {
  it("averages words per line in each ten minutes", () => {
    const rows = [
      ["00:00:01.000", "one two three"],
      ["00:09:59.000", "one two three four five"],
      ["00:20:00.000", "one two"],
    ].map(([startTime, text]) => ({ startTime, text }))
    assert.deepEqual(sentenceLengthPer10Min(rows), [4, null, 2])
  })
})
