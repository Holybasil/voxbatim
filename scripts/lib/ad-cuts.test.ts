import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  type AlignedSeam,
  type CutJoin,
  type PlannedSeam,
  type SeamWord,
  type SilenceLevel,
  type WordsFile,
  adFlagsFromCuts,
  alignSeam,
  checkSeams,
  clampCuts,
  clampToCuts,
  collapseSeconds,
  cutSentences,
  cutTrimmed,
  cutsInOrder,
  detectAdCuts,
  episodeWords,
  keepRanges,
  keptPart,
  mergeEdgeCuts,
  planCuts,
  seamReport,
  shiftSeconds,
  sideChanges,
  totalCutSeconds,
  unshiftSeconds,
  usableMaster,
} from "./ad-cuts.ts"
import type { Span } from "./silence.ts"
import { secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

/** An episode as ingested: a head ad, a mid-roll, and a tail ad on a 1554s delivered file. */
const CUTS: Span[] = [
  [0, 62],
  [1061.96, 1178.18],
  [1530.72, 1550.94],
]
const SOURCE_DURATION = 1554

type SeamFixture = Pick<PlannedSeam, "edge" | "boundary"> & {
  expected: number
  words: SeamWord[]
  silence: SilenceLevel[]
}
type Placed = Extract<AlignedSeam, { at: number }>

const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} !== ${b}`)

describe("collapseSeconds", () => {
  const cuts: Span[] = [
    [100, 160],
    [400, 430],
  ]

  it("leaves a time before the first cut alone", () => {
    assert.equal(collapseSeconds(42, cuts), 42)
    assert.equal(collapseSeconds(100, cuts), 100)
  })

  it("moves a time after a cut back by what the cut removed", () => {
    assert.equal(collapseSeconds(160, cuts), 100)
    assert.equal(collapseSeconds(250, cuts), 190)
  })

  it("puts a time inside a cut on the seam", () => {
    assert.equal(collapseSeconds(130, cuts), 100)
    assert.equal(collapseSeconds(415, cuts), 340)
  })

  it("adds up every cut before the time, in any order", () => {
    assert.equal(collapseSeconds(500, cuts), 410)
    assert.equal(collapseSeconds(500, [...cuts].reverse()), 410)
  })
})

describe("unshiftSeconds", () => {
  it("inverts shiftSeconds for every kept instant", () => {
    for (const delivered of [62, 100, 1061.9, 1178.18, 1400, 1530.7, 1550.94, 1554]) {
      const trimmed = shiftSeconds(delivered, CUTS)
      assert.notEqual(trimmed, null, `${delivered}s should not be inside a cut`)
      close(unshiftSeconds(trimmed!, CUTS), delivered)
    }
  })

  it("maps the trimmed edge trim points back onto the delivered timeline", () => {
    close(unshiftSeconds(3.603, CUTS), 65.603)
    close(unshiftSeconds(1351.93, CUTS), 1530.15)
  })
})

describe("keepRanges", () => {
  it("covers everything the cuts do not", () => {
    const keep = keepRanges(CUTS, SOURCE_DURATION)
    const covered = keep.reduce((sum, [s, e]) => sum + (e - s), 0)

    close(covered + totalCutSeconds(CUTS), SOURCE_DURATION)
  })

  it("returns ascending, non-overlapping ranges", () => {
    const keep = keepRanges(CUTS, SOURCE_DURATION)
    for (let i = 0; i + 1 < keep.length; i++) assert.ok(keep[i][1] <= keep[i + 1][0])
  })
})

describe("mergeEdgeCuts", () => {
  const TRIMMED_DURATION = 1355.755

  it("absorbs a head trim into the existing head cut", () => {
    const next = mergeEdgeCuts(CUTS, {
      headCut: 3.603,
      tailCut: TRIMMED_DURATION,
      trimmedDuration: TRIMMED_DURATION,
      sourceDuration: SOURCE_DURATION,
    })

    assert.deepEqual(next[0], [0, 65.603])
    assert.equal(next.length, CUTS.length)
  })

  it("absorbs a tail trim into the existing tail cut and runs it to the end", () => {
    const next = mergeEdgeCuts(CUTS, {
      headCut: 0,
      tailCut: 1351.93,
      trimmedDuration: TRIMMED_DURATION,
      sourceDuration: SOURCE_DURATION,
    })

    assert.deepEqual(next.at(-1), [1530.15, SOURCE_DURATION])
    assert.equal(next.length, CUTS.length)
  })

  it("keeps adCuts a complete description of delivered → served", () => {
    /*
     * The invariant that makes this safe to do at all: the delivered audio is gone, so adCuts plus
     * sourceDurationSeconds are the only record of what was removed. They have to keep adding up.
     */
    const headCut = 3.603
    const tailCut = 1351.93
    const next = mergeEdgeCuts(CUTS, {
      headCut,
      tailCut,
      trimmedDuration: TRIMMED_DURATION,
      sourceDuration: SOURCE_DURATION,
    })

    assert.deepEqual(next, [
      [0, 65.603],
      [1061.96, 1178.18],
      [1530.15, SOURCE_DURATION],
    ])
    close(SOURCE_DURATION - totalCutSeconds(next), tailCut - headCut, 0.01)
  })

  it("creates a head cut on an episode that had none", () => {
    const next = mergeEdgeCuts([], {
      headCut: 2,
      tailCut: 98,
      trimmedDuration: 100,
      sourceDuration: 100,
    })

    assert.deepEqual(next, [
      [0, 2],
      [98, 100],
    ])
  })

  it("returns the cuts unchanged when there is nothing to trim", () => {
    const next = mergeEdgeCuts(CUTS, {
      headCut: 0,
      tailCut: TRIMMED_DURATION,
      trimmedDuration: TRIMMED_DURATION,
      sourceDuration: SOURCE_DURATION,
    })

    assert.deepEqual(next, CUTS)
  })
})

describe("clampCuts", () => {
  it("ends a cut at the audio's end when the transcript ran past it", () => {
    assert.deepEqual(
      clampCuts(
        [
          [0, 10],
          [100, 130],
        ],
        120,
      ),
      [
        [0, 10],
        [100, 120],
      ],
    )
  })

  it("drops a cut that starts after the audio ends", () => {
    assert.deepEqual(clampCuts([[125, 130]], 120), [])
  })

  it("brings an episode's self-check inside tolerance", () => {
    const detected: Span[] = [
      [0, 101.96],
      [1038.96, 1169.96],
      [1699.96, 1752.94],
    ]
    const expected = 1723.69 - 1465

    assert.ok(Math.abs(totalCutSeconds(detected) - expected) > 3)
    assert.ok(Math.abs(totalCutSeconds(clampCuts(detected, 1723.69)) - expected) < 3)
  })
})

describe("checkSeams", () => {
  const BODY = [
    "The quiet harbor woke slowly as fishermen untangled their nets before dawn.",
    "Gulls circled the lighthouse while the baker opened his narrow shop.",
    "Children raced along the seawall shouting about a stranded whale.",
    "By noon the whole village had gathered on the pebbled shore.",
    "Nobody could remember the last time anything so strange had happened.",
  ]
  const AD = "Try Acme mattresses today with code SLEEP for fifteen percent off your order."
  const MASTER = `WEBVTT\n\n00:00:00.000 --> 00:01:00.000\n${BODY.join(" ")}\n`
  const DELIVERED = [AD, BODY[0], BODY[1], BODY[2], AD, AD, BODY[3], BODY[4], AD].map((text, i) => ({
    startTime: secondsToTimestamp(i * 5),
    endTime: secondsToTimestamp(i * 5 + 5),
    text,
  }))
  const statuses = (cuts: Span[]) => checkSeams(DELIVERED, cuts, MASTER).map(s => s.status)

  it("calls every seam continuous when the cuts remove exactly the ads", () => {
    assert.deepEqual(
      statuses([
        [0, 5],
        [20, 30],
        [40, 45],
      ]),
      ["continuous", "continuous", "continuous"],
    )
  })

  it("names the episode words a cut that is too wide removed", () => {
    const seams = checkSeams(
      DELIVERED,
      [
        [0, 5],
        [15, 30],
        [40, 45],
      ],
      MASTER,
    )

    assert.equal(seams[1].status, "missing")
    assert.match(seams[1].missing, /^children raced along the seawall/)
  })

  it("does not call a seam continuous when ad copy is left beside it", () => {
    assert.notEqual(
      statuses([
        [0, 5],
        [20, 25],
        [40, 45],
      ])[1],
      "continuous",
    )
  })

  it("catches a tail cut that took the episode's last line with it", () => {
    const seams = checkSeams(
      DELIVERED,
      [
        [0, 5],
        [20, 30],
        [35, 45],
      ],
      MASTER,
    )

    assert.equal(seams[2].status, "missing")
    assert.match(seams[2].missing, /^nobody could remember/)
  })

  it("reports where each seam lands on the trimmed timeline", () => {
    const seams = checkSeams(
      DELIVERED,
      [
        [0, 5],
        [20, 30],
        [40, 45],
      ],
      MASTER,
    )

    assert.deepEqual(
      seams.map(s => s.trimmedAt),
      [0, 15, 25],
    )
  })
})

describe("seamReport", () => {
  it("is one line when every seam is continuous", () => {
    const report = seamReport([{ cut: [0, 5], trimmedAt: 0, status: "continuous", missing: "" }])

    assert.equal(report.ok, true)
    assert.deepEqual(report.lines, ["seams: all 1 continuous with the publisher transcript"])
  })

  it("names only the seams that are not, with the words that went missing", () => {
    const report = seamReport([
      { cut: [0, 5], trimmedAt: 0, status: "continuous", missing: "" },
      { cut: [15, 30], trimmedAt: 10, status: "missing", missing: "children raced" },
    ])

    assert.equal(report.ok, false)
    assert.deepEqual(report.lines, ["Seam at 00:00:10.000 (delivered 15.00s → 30.00s) is missing: «children raced»"])
  })
})

/*
 * One episode as delivered: whisper's word end times (`t_dtw`, from the whole-episode decode) and
 * ffmpeg's silence around each of its four seams. The times and silences are measured; the words are
 * invented, with the same shared and differing runs as the real ones.
 * The cut points a person settled by ear were 92.4, 1209.8, 1333.78 and 1634.85.
 */
const BURNER_MASTER = `WEBVTT

00:00:00.000 --> 00:10:00.000
Every time we start cooking with AI and ignoring our pantry, we lose the whole evening. A recipe is a map, not a promise. My name's Dana Whitlow, and I teach home cooking at the Lakeside Culinary Institute downtown. And that is really part of the main idea of my second book, which is called The Patient Cook. And this lovely old serving bowl that I treasure and love is scattered all over the floor. And thank you for the tip. And the other point that you made that fits right here is to notice how each guest tends to taste a sauce and ask them, you know, what do you notice first? Well, Tomas, I hoped today would be a lively chat 'cause yours always are. Let me finish the way we usually do. I have three questions. If you could give our listeners one quick, surprisingly fun dish or habit to try to cook with AI that might completely change how they plan meals, what would it be? Also, look for our shopping lists and recipe cards for those of you hoping to cook more at home. We post new cards with each and every episode. Go to notes.backburner.example.
`
const wordsOf = (text: string): SeamWord[] =>
  text.split(" ").map(w => {
    const at = w.lastIndexOf("@")
    return { text: w.slice(0, at), end: Number(w.slice(at + 1)) }
  })
const BURNER_SEAMS: (SeamFixture & { byEar: number })[] = [
  {
    edge: "end",
    boundary: 89.96,
    byEar: 92.4,
    expected: 92.58,
    words: wordsOf(
      "kitchen.@81.50 Plan@82.22 your@82.44 weekly@83.04 menus@83.56 with@83.84 AI@84.20 that@84.62 learns@84.86 what@85.06 you@85.42 love@85.70 cooking.@86.30 Find@86.62 out@86.86 at@87.04 pantrypal.example.@88.42 That's@88.92 pantrypal.@89.48 Every@95.12 time@95.68 we@95.88 start@96.04 cooking@96.26 with@96.46 AI@96.72 and@96.98 ignoring@97.30 our@97.50 pantry.@98.48",
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [79.96, 80.35],
          [86.16, 86.42],
          [89.57, 89.93],
          [92.38, 95.52],
        ],
      },
      {
        level: "-30dB",
        ranges: [
          [79.96, 80.36],
          [81.34, 81.81],
          [86.15, 86.42],
          [88.39, 88.65],
          [89.56, 89.93],
          [90.7, 91],
          [92.25, 95.53],
        ],
      },
    ],
  },
  {
    edge: "start",
    boundary: 1210.92,
    byEar: 1209.8,
    expected: 1209.64,
    words: wordsOf(
      "point@1201.96 that@1202.10 you@1202.22 made@1202.46 that@1202.62 fits@1202.86 right@1203.04 here@1203.30 is@1203.58 to@1203.94 notice@1204.18 how@1204.44 each@1204.66 guest@1204.86 tends@1205.20 to@1205.44 taste@1205.66 a@1206.04 sauce@1206.68 and@1207.10 ask@1207.40 them,@1207.72 you@1207.78 know,@1207.94 what@1208.04 do@1208.14 you@1208.20 notice@1208.38 first?@1209.08 Hi,@1211.42 Dana@1211.66 here.@1212.12 One@1212.60 thing@1212.74 I've@1212.96 noticed@1213.16 is@1213.34 that@1213.50 knowing@1213.82 a@1213.98 good@1214.34 recipe@1214.78 is@1215.12 only@1215.56 part@1215.86 of@1216.00 the@1216.10 job.@1216.52 You@1216.92 also@1217.22 have@1217.42 to@1217.52 help@1217.68 people@1217.94 feel@1218.38 why@1218.74 it@1218.98 matters@1219.34 to@1219.54",
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [1200.92, 1201.43],
          [1208.54, 1209.84],
          [1211.94, 1212.46],
          [1216.39, 1216.86],
          [1219.76, 1220.32],
        ],
      },
      {
        level: "-30dB",
        ranges: [
          [1200.92, 1201.43],
          [1208.52, 1210.01],
          [1210.86, 1211.15],
          [1211.93, 1212.46],
          [1216.39, 1216.86],
          [1219.74, 1220.44],
        ],
      },
    ],
  },
  {
    edge: "end",
    boundary: 1332.32,
    byEar: 1333.78,
    expected: 1333.87,
    words: wordsOf(
      "Gigbay.example@1324.38 to@1324.54 find@1324.78 skilled@1324.98 cooks@1325.26 ready@1325.62 to@1325.92 help@1326.08 staff@1326.30 your@1326.60 next@1326.96 event.@1327.56 That's@1327.84 G-I-G-B-A-Y@1329.70 dot@1330.12 example.@1330.78 Gigbay.example.@1332.54 Well,@1334.16 Tomas,@1334.64 I@1334.98 hoped@1335.14 today@1335.34 would@1335.46 be@1335.56 a@1335.68 lively@1336.14 chat@1336.74 because@1337.04 yours@1337.42 always@1337.80 are.@1338.24 Let@1338.52 me@1338.64 finish@1338.72 the@1338.88 way@1339.06 we@1339.20 usually@1339.44 do.@1339.94 I@1340.16 have@1340.30 three@1340.52",
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [1322.4, 1323.06],
          [1328.46, 1328.77],
          [1331.38, 1331.76],
          [1334.43, 1334.88],
          [1338.14, 1338.43],
          [1339.84, 1340.11],
        ],
      },
      {
        level: "-30dB",
        ranges: [
          [1322.32, 1323.06],
          [1328.41, 1328.77],
          [1330.74, 1331.02],
          [1331.37, 1331.76],
          [1332.26, 1332.69],
          [1333.73, 1334.01],
          [1334.42, 1334.88],
          [1338.12, 1338.43],
          [1339.82, 1340.11],
        ],
      },
    ],
  },
  {
    edge: "start",
    boundary: 1634.1,
    byEar: 1634.85,
    expected: 1635.77,
    words: wordsOf(
      "for@1625.32 those@1625.54 of@1625.70 you@1625.78 hoping@1626.14 to@1626.36 cook@1626.56 more@1626.98 at@1627.44 home.@1628.18 We@1628.74 post@1628.94 new@1629.40 cards@1629.80 with@1630.06 each@1630.36 and@1630.48 every@1630.66 episode.@1631.30 Go@1631.38 to@1631.52 notes.backburner.example.@1634.30 Before@1636.12 we@1636.30 sign@1636.52 off@1636.90 today,@1637.00 let@1637.16 me@1637.28 just@1637.38 say@1637.52 thank@1637.78 you@1637.94 for@1638.10 listening.@1638.58 It@1638.86 honestly@1639.08 means@1639.32 so@1639.44 much@1639.62 to@1639.80 hear@1639.96 how@1640.12 cooks@1640.38 all@1640.84 over@1641.08 the@1641.20 world@1641.40 are@1641.56 trying@1641.80 these@1642.06 recipes@1642.44 in@1642.68 their@1642.82 own@1643.06",
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [1634.28, 1635.97],
          [1638.46, 1638.78],
          [1643.51, 1643.94],
        ],
      },
      {
        level: "-30dB",
        ranges: [
          [1628.13, 1628.55],
          [1634.09, 1635.98],
          [1636.71, 1636.96],
          [1638.39, 1638.81],
          [1643.31, 1643.95],
        ],
      },
    ],
  },
]
const alignBurner = (seam: SeamFixture) =>
  alignSeam({ ...seam, inEpisode: episodeWords(seam.words, BURNER_MASTER, seam) })

describe("alignSeam", () => {
  it("puts every seam of the burner episode within 0.3s of the cut by ear, or inside the silence it found", () => {
    for (const seam of BURNER_SEAMS) {
      const { at, silence } = alignBurner(seam) as Placed
      assert.ok(
        Math.abs(at - seam.byEar) <= 0.3 || (at >= silence[0] && at <= silence[1]),
        `${seam.boundary}: ${at} vs ${seam.byEar}`,
      )
    }
  })

  it("lands on the cut points worked out by hand from the rule", () => {
    assert.deepEqual(
      BURNER_SEAMS.map(alignBurner).map(r => r.at),
      BURNER_SEAMS.map(s => s.expected),
    )
  })

  it("cuts between the last word of one side and the first of the other", () => {
    assert.deepEqual(
      BURNER_SEAMS.map(alignBurner).map(r => (r as Placed).between),
      [
        ["pantrypal.", "Every"],
        ["first?", "Hi,"],
        ["Gigbay.example.", "Well,"],
        ["notes.backburner.example.", "Before"],
      ],
    )
  })

  it("ignores the longer silence inside «Well, Tomas» and falls back to the louder level between the words", () => {
    const result = alignBurner(BURNER_SEAMS[2]) as Placed

    assert.equal(result.level, "-30dB")
    assert.deepEqual(result.silence, [1333.73, 1334.01])
  })

  it("is not turned by ad words the publisher transcript happens to share", () => {
    const tail = BURNER_SEAMS[3]
    const inEpisode = episodeWords(tail.words, BURNER_MASTER, tail)
    const thank = tail.words.findIndex(w => w.text === "thank")

    assert.deepEqual(inEpisode.slice(thank, thank + 3), [false, false, false])
    assert.equal(sideChanges(inEpisode).filter(c => c.to === "episode").length, 0)
  })

  it("counts every trigram the publisher transcript has when it is not told where the seam is", () => {
    const tail = BURNER_SEAMS[3]
    const inEpisode = episodeWords(tail.words, BURNER_MASTER)
    const thank = tail.words.findIndex(w => w.text === "thank")

    assert.deepEqual(inEpisode.slice(thank, thank + 3), [true, true, true])
  })

  it("takes the change nearest whisper's cue boundary when there is more than one", () => {
    const words = Array.from({ length: 24 }, (_, i) => ({ text: `w${i}`, end: i }))
    const inEpisode = [...Array(6).fill(true), ...Array(6).fill(false), ...Array(6).fill(true), ...Array(6).fill(false)]
    const result = alignSeam({
      edge: "start",
      boundary: 17,
      words,
      inEpisode,
      silence: [
        {
          level: "-38dB",
          ranges: [
            [5.2, 5.8],
            [17.2, 17.8],
          ],
        },
      ],
    })

    assert.deepEqual((result as Placed).between, ["w17", "w18"])
  })

  it("leaves the seam alone, saying why, when the words never change side", () => {
    const seam = BURNER_SEAMS[1]
    const before = seam.words.filter(w => w.end < 1210)
    const result = alignSeam({ ...seam, words: before, inEpisode: episodeWords(before, BURNER_MASTER, seam) })

    assert.equal(result.at, null)
    assert.match(result.reason, /no change from episode to ad/)
  })

  it("leaves the seam alone, saying why, when there is no silence between the two words", () => {
    const result = alignBurner({ ...BURNER_SEAMS[2], silence: [{ level: "-38dB", ranges: [[1334.43, 1334.88]] }] })

    assert.equal(result.at, null)
    assert.match(result.reason, /no silence between «Gigbay\.example\.» and «Well,»/)
  })
})

const HEAD_PROMO =
  "in@62.14 kitchens.@62.92 When@63.38 you're@63.52 choosing@63.76 meals@64.16 that@64.44 suit@64.68 your@64.86 family,@65.64 hearing@65.82 how@66.08 other@66.38 parents@66.72 rethink@67.30 their@67.54 weeknights@67.92 can@68.16 give@68.32 you@68.42 a@68.60 new@68.94 idea@69.56 for@70.02 your@70.26 own.@70.92 That's@71.40 Table@71.78 Talk,@72.42 the@72.54 parent@72.94 sessions.@73.66 Follow@74.20 wherever@74.70 you@74.98 get@75.18 your@75.34 podcasts.@76.46"
const PATIENCE_MASTER = `WEBVTT

00:00:00.000 --> 00:10:00.000
Dana Whitlow: Patience and timing are essential for good cooking at home or outdoors. My name's Dana Whitlow, and I teach home cooking at the Lakeside Culinary Institute downtown. Welcome to Back Burner at Home, the podcast. Today, I look forward to talking with Ines Morrow. Ines runs Pantrypal's test kitchen, where she oversees recipes, testing, and photography. She's a seasoned cook with a background spanning food trucks to hotel kitchens.

00:10:00.000 --> 00:20:00.000
This episode was made by Joel Park, Mira Santos, and me, Dana Whitlow. Our music is by Ollie Fenn. With special thanks to Copper Pot Audio. Please look for us online, or wherever you get your podcasts. Do subscribe and leave us a rating. Also, follow us online for weekly kitchen tips.
`
const WEEKNIGHT_MASTER = `WEBVTT

00:00:00.000 --> 00:10:00.000
Dana Whitlow: Weeknights can be hectic, but with a little planning and batching, you can have wonderful dinners. My name is Dana Whitlow, and I teach home cooking at the Lakeside Culinary Institute downtown. Welcome to Back Burner at Home, the podcast.

00:10:00.000 --> 00:20:00.000
With special thanks to Copper Pot Audio. Please look for us online, or wherever you get your podcasts. Do subscribe and leave us a rating.
`
const SHORT_ORDER_MASTER = `WEBVTT

00:00:00.000 --> 00:10:00.000
In a season when grocery stores can stock and sell everything, cooking simply and being able to taste your food in a patient way can make a real difference. Thanks again, Priya, truly, for joining me this morning. Your ideas about what makes for a good pantry really change the whole process of feeding ourselves on busy school days. I hope everyone is picking up what we might do on Sunday to prepare, how we can shop smarter, and then we can end up serving our best meals on those evenings. Thanks, all, for joining us for this Short Order episode of Back Burner at Home, the Podcast. I really appreciate Priya and her advice about salt in sauces. Really paying attention to salt, those pinches you add, can be incredibly useful. To learn more about these pantry habits and other kitchen habits, browse our full recipe archive. We have dozens of episodes to teach you simple, dependable kitchen skills. And do remember to visit our cooking club pages at backburner.example/club to find recipes and guides to help you sort out the problems that keep bothering you in your kitchen.
`
const FRESH_SEAMS: (SeamFixture & { name: string; master: string })[] = [
  {
    name: "the patience episode's head",
    master: PATIENCE_MASTER,
    edge: "end",
    boundary: 75.72,
    expected: 77.8,
    words: wordsOf(
      `${HEAD_PROMO.replace(/@(\d+\.\d+)/g, (_, t) => `@${(Number(t) - 0.01).toFixed(2)}`)} Patience@81.69 and@81.89 timing@82.47 are@83.13 essential@83.79 for@84.33 good@84.77 cooking@85.57 at@85.97 home@86.45 or@87.33 outdoors.@88.29 My@88.89 name's@89.19 Dana@89.43`,
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [70.59, 70.92],
          [77.6, 81.28],
          [86.64, 87.19],
          [88.04, 88.72],
        ],
      },
    ],
  },
  {
    name: "the weeknight episode's head",
    master: WEEKNIGHT_MASTER,
    edge: "end",
    boundary: 77.76,
    expected: 77.8,
    words: wordsOf(
      `${HEAD_PROMO} Weeknights@81.30 can@81.54 be@81.74 hectic,@82.52 but@82.80 with@82.96 a@83.08 little@83.28 planning@83.94 and@84.80 batching,@85.54 you@85.70 can@85.88 have@86.06 wonderful@86.70 dinners.@87.68`,
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [62.67, 63.07],
          [70.59, 70.92],
          [77.6, 80.58],
          [82.38, 82.73],
          [84.21, 84.64],
          [87.57, 88],
        ],
      },
    ],
  },
  {
    name: "the short order's tail",
    master: SHORT_ORDER_MASTER,
    edge: "start",
    boundary: 1248.68,
    expected: 1246.74,
    words: wordsOf(
      "skills.@1234.56 And@1234.90 do@1235.06 remember@1235.32 to@1235.48 visit@1235.70 our@1235.86 cooking@1236.02 club@1236.32 pages@1236.84 at@1237.24 backburner.example@1238.82 slash@1239.08 club@1239.50 to@1240.06 find@1240.30 recipes@1240.88 and@1241.20 guides@1241.58 to@1241.86 help@1242.08 you@1242.30 sort@1242.62 out@1242.96 the@1243.18 problems@1243.54 that@1243.80 keep@1243.92 bothering@1244.34 you@1244.64 in@1244.86 your@1245.02 kitchen.@1245.94 Thanks@1247.04 for@1247.18 joining@1247.40 me@1247.56 for@1247.72 this@1247.86 Short@1248.10 Orders@1248.34 episode.@1249.06 If@1249.64 these@1249.82 tips@1250.18 were@1250.50 useful,@1251.02 I'd@1251.42 love@1251.64 for@1251.80 you@1251.88 to@1251.98 hear@1252.20 the@1252.32 full@1252.46 episode@1252.72 that@1253.10 started@1253.38 this@1253.84 whole@1254.08 thing.@1254.64",
    ),
    silence: [
      {
        level: "-38dB",
        ranges: [
          [1245.8, 1246.94],
          [1248.91, 1249.53],
          [1250.95, 1251.24],
        ],
      },
    ],
  },
]
const alignFresh = (seam: SeamFixture & { master: string }) =>
  alignSeam({ ...seam, inEpisode: episodeWords(seam.words, seam.master, seam) })

describe("alignSeam on ad copy that repeats the publisher transcript elsewhere", () => {
  it("lands each seam in the silence between the ad and the episode", () => {
    for (const seam of FRESH_SEAMS) assert.equal(alignFresh(seam).at, seam.expected, seam.name)
  })

  it("splits the ad's last word from the episode's first", () => {
    assert.deepEqual(
      FRESH_SEAMS.map(alignFresh).map(r => (r as Placed).between),
      [
        ["podcasts.", "Patience"],
        ["podcasts.", "Weeknights"],
        ["kitchen.", "Thanks"],
      ],
    )
  })

  it("leaves position out of it when the episode side has fewer than two trigrams to place it", () => {
    const tail = FRESH_SEAMS[2]
    const unplaced: Pick<PlannedSeam, "edge" | "boundary"> = { edge: "end", boundary: 1300 }
    const oneTrigram: Pick<PlannedSeam, "edge" | "boundary"> = { edge: "start", boundary: 1234.6 }

    assert.deepEqual(episodeWords(tail.words, tail.master, unplaced), episodeWords(tail.words, tail.master))
    assert.deepEqual(episodeWords(tail.words, tail.master, oneTrigram), episodeWords(tail.words, tail.master))
  })

  it("used to take the shared words for the episode and find no silence", () => {
    for (const seam of FRESH_SEAMS) {
      const result = alignSeam({ ...seam, inEpisode: episodeWords(seam.words, seam.master) })
      assert.equal(result.at, null, seam.name)
      assert.match(result.reason, /no silence between/, seam.name)
    }
  })
})

describe("planCuts", () => {
  const STORY = [
    "The quiet harbor woke slowly as fishermen untangled their nets before dawn.",
    "Gulls circled the lighthouse while the baker opened his narrow shop.",
    "Children raced along the seawall shouting about a stranded whale.",
    "By noon the whole village had gathered on the pebbled shore.",
    "Nobody could remember the last time anything so strange had happened.",
  ]
  const MASTER = `WEBVTT\n\n00:00:00.000 --> 00:01:00.000\n${STORY.join(" ")}\n`
  const AD = "Try Acme mattresses today with code SLEEP for fifteen percent off your order."
  const cue = (start, end, text) => ({ start, end, text })

  it("starts a head ad at zero and moves only the seam where the episode begins", () => {
    const cues = [cue(0.4, 30, AD), cue(30, 40, STORY[0]), cue(40, 50, STORY[1])]
    const { cuts, seams } = planCuts(cues, [{ first: 0, last: 0 }], MASTER, 100)

    assert.deepEqual(cuts, [[0, 30]])
    assert.deepEqual(seams, [{ cut: 0, edge: "end", boundary: 30, window: [0.4, 45] }])
  })

  it("measures a seam across both neighbouring cues, and at least 15s either side", () => {
    const cues = [cue(0, 10, STORY[0]), cue(10, 50, STORY[1]), cue(50, 55, AD), cue(55, 60, AD), cue(60, 64, STORY[2])]
    const { seams } = planCuts(cues, [{ first: 2, last: 3 }], MASTER, 100)

    assert.deepEqual(
      seams.map(s => [s.edge, s.boundary, s.window]),
      [
        ["start", 50, [10, 65]],
        ["end", 60, [45, 75]],
      ],
    )
  })

  it("runs the last ad to the end of the file once the episode has said its last line", () => {
    const cues = [
      cue(0, 10, STORY.slice(0, 3).join(" ")),
      cue(10, 20, STORY.slice(3).join(" ")),
      cue(20, 30, AD),
      cue(30, 34, "Nobody could remember the last time anything"),
      cue(34, 40, AD),
    ]
    const { cuts, isAd, seams } = planCuts(cues, [{ first: 2, last: 2 }], MASTER, 42)

    assert.deepEqual(cuts, [[20, 42]])
    assert.deepEqual(isAd, [false, false, true, true, true])
    assert.deepEqual(
      seams.map(s => s.edge),
      ["start"],
    )
  })

  it("keeps an ad in the middle where it is when the episode goes on after it", () => {
    const cues = [cue(0, 10, STORY.slice(0, 2).join(" ")), cue(10, 20, AD), cue(20, 30, STORY.slice(2).join(" "))]
    const { cuts, isAd } = planCuts(cues, [{ first: 1, last: 1 }], MASTER, 40)

    assert.deepEqual(cuts, [[10, 20]])
    assert.deepEqual(isAd, [false, true, false])
  })
})

describe("clampToCuts", () => {
  it("pulls an end that falls inside a cut back to the cut's start, and a start forward to its end", () => {
    assert.deepEqual(clampToCuts(5, 12, [[10, 20]]), [5, 10])
    assert.deepEqual(clampToCuts(15, 25, [[10, 20]]), [20, 25])
  })

  it("leaves nothing of a range wholly inside a cut", () => {
    assert.equal(clampToCuts(12, 18, [[10, 20]]), null)
  })
})

describe("adFlagsFromCuts", () => {
  it("counts a cue as cut when its middle is", () => {
    const cues = [
      { start: 0, end: 10, text: "a" },
      { start: 10, end: 14, text: "b" },
      { start: 14, end: 30, text: "c" },
    ]

    assert.deepEqual(adFlagsFromCuts(cues, [[9, 15]]), [false, true, false])
  })
})

describe("cutSentences", () => {
  const MASTER = `WEBVTT\n\n00:00:00.000 --> 00:01:00.000\nEvery time we start cooking with AI, we lose the evening. And ask them, you know, what do you notice first? Well, Tomas, I hoped today would be fun. Go to notes.backburner.example.\n`
  const cue = (start, end, text) => ({ start, end, text })
  const cues = [
    cue(0, 30, "Find out at pantrypal.example. That's pantrypal."),
    cue(29.96, 40, "Every time we start cooking with AI, we lose the evening."),
    cue(40, 49, "And ask them, you know,"),
    cue(49, 50.6, "what do you notice first?"),
    cue(50.92, 60, "Hi, Dana here. Try Pantrypal today."),
    cue(60, 72.32, "Visit Gigbay.example right now."),
    cue(72.32, 80, "Well, Tomas, I hoped today would be fun."),
    cue(80, 84.1, "Go to notes.backburner.example"),
    cue(84.1, 90, "Before we sign off, thank you for listening."),
  ]
  const isAd = [true, false, false, false, true, true, false, false, true]
  const cuts: Span[] = [
    [0, 32.58],
    [49.64, 73.87],
    [85.77, 90],
  ]
  const result = cutSentences(cues, isAd, cuts, MASTER)
  const seconds = s => [timestampToSeconds(s.startTime), timestampToSeconds(s.endTime)]

  it("keeps every episode line and drops every ad line", () => {
    assert.deepEqual(
      result.sentences.map(s => s.text),
      [
        "Every time we start cooking with AI, we lose the evening.",
        "And ask them, you know, what do you notice first?",
        "Well, Tomas, I hoped today would be fun.",
        "Go to notes.backburner.example",
      ],
    )
    assert.equal(result.dropped, 6)
  })

  it("never splits an episode line and an ad line into one, even with no full stop between them", () => {
    assert.ok(result.sentences.every(s => !/Before we sign/.test(s.text)))
  })

  it("pulls the lines either side of a cut onto it, so they meet with nothing between", () => {
    assert.deepEqual(result.kept.map(seconds), [
      [32.58, 40],
      [40, 49.64],
      [73.87, 80],
      [80, 85.77],
    ])
  })

  it("leaves no gap, no overlap and no empty line on the trimmed timeline, ending where the audio does", () => {
    const lines = result.sentences.map(seconds)
    for (let i = 0; i < lines.length; i++) {
      assert.ok(lines[i][1] > lines[i][0])
      if (i) assert.ok(Math.abs(lines[i][0] - lines[i - 1][1]) < 0.002, `gap before line ${i}`)
    }
    assert.equal(lines[0][0], 0)
    assert.ok(Math.abs(lines.at(-1)![1] - (90 - totalCutSeconds(cuts))) < 0.002)
  })

  it("says nothing when what it kept and dropped agrees with the publisher transcript", () => {
    assert.deepEqual(result.warnings, [])
  })

  it("warns about a dropped line the publisher transcript has, and a kept line it lacks", () => {
    const flags = [...isAd]
    flags[3] = true
    flags[4] = false
    const warned = cutSentences(cues, flags, [[0, 32.58]], MASTER).warnings

    assert.ok(warned.some(w => /^Dropped a line the publisher transcript has .*what do you notice first/.test(w)))
    assert.ok(warned.some(w => /^Kept a line the publisher transcript lacks .*Dana here/.test(w)))
  })

  it("drops an episode line that lies wholly inside a cut, and says so", () => {
    const warned = cutSentences(cues, isAd, [[0, 41]], null)

    assert.ok(warned.warnings.some(w => /wholly inside a cut.*Every time we start/.test(w)))
    assert.ok(!warned.sentences.some(s => /Every time we start/.test(s.text)))
  })

  it("keeps a line whisper gave no length when no cut touches it", () => {
    const zero = [
      { start: 0, end: 4, text: "Hello there." },
      { start: 4, end: 9, text: "This ad is here." },
      { start: 9, end: 12, text: "We are back." },
      { start: 20, end: 20, text: "Yeah." },
      { start: 20, end: 22, text: "Right." },
    ]
    const out = cutSentences(zero, [false, true, false, false, false], [[4, 9]], null)

    assert.deepEqual(out.warnings, [])
    assert.ok(out.sentences.some(s => s.text === "Yeah."))
  })

  it("feeds checkSeams lines it can call continuous", () => {
    assert.deepEqual(
      checkSeams(result.kept, cuts, MASTER).map(s => s.status),
      ["continuous", "continuous", "continuous"],
    )
  })
})

describe("a publisher transcript that is not captions", () => {
  const HTML = "<html><body><p>Every time we start cooking with AI</p></body></html>"

  it("is treated as no transcript at all", () => {
    assert.equal(usableMaster(HTML), null)
    assert.equal(usableMaster(BURNER_MASTER), BURNER_MASTER)
  })

  it("leaves detectAdCuts with nothing to cut rather than throwing", () => {
    const { cuts, blocks } = detectAdCuts("WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nHello there, everyone.\n", HTML)

    assert.deepEqual(cuts, [])
    assert.deepEqual(blocks, [])
  })
})

describe("cutsInOrder", () => {
  it("accepts cuts that run forward one after another", () => {
    assert.ok(
      cutsInOrder([
        [0, 92.58],
        [1209.64, 1333.87],
      ]),
    )
  })

  it("refuses a cut a seam moved past its own other end", () => {
    assert.ok(
      !cutsInOrder([
        [112, 106],
        [140, 200],
      ]),
    )
  })

  it("refuses a cut that runs into the next one", () => {
    assert.ok(
      !cutsInOrder([
        [100, 145],
        [140, 200],
      ]),
    )
  })
})

describe("cutSentences, with a hand-made cut inside one long cue", () => {
  const cues = [
    { start: 100, end: 110, text: "The harbor woke slowly." },
    { start: 110, end: 140, text: "Gulls circled while the baker opened, try Acme today, his narrow shop." },
    { start: 140, end: 150, text: "Children raced along the seawall." },
  ]
  const cuts: Span[] = [[111, 124]]
  const result = cutSentences(cues, adFlagsFromCuts(cues, cuts), cuts)
  const seconds = s => [timestampToSeconds(s.startTime), timestampToSeconds(s.endTime)]

  it("does not pull the neighbours onto the cut over the line that spans it", () => {
    assert.deepEqual(result.sentences.map(seconds), [
      [100, 110],
      [110, 127],
      [127, 137],
    ])
  })

  it("says the spanning line still holds what was cut", () => {
    assert.deepEqual(result.warnings, [
      "Episode line spans a whole cut, so it still holds what was cut: «Gulls circled while the baker opened, try Acme today, his narrow shop.»",
    ])
  })
})

describe("cutTrimmed", () => {
  const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
  const seconds = s => [timestampToSeconds(s.startTime), timestampToSeconds(s.endTime)]
  const priorCuts: Span[] = [
    [0, 101.96],
    [1038.96, 1169.96],
    [1699.96, 1723.686],
  ]
  const sentences = [
    row(5.44, 12.58, "Weeknights can be hectic."),
    row(936, 938.64, "Really good advice."),
    row(938.64, 940.54, "Well, Rosa, you've cooked here before."),
    row(950, 951, "Thank you."),
    row(960, 961, "Thank you."),
  ]
  const words: WordsFile & { whisperModel: string } = {
    whisperModel: "large",
    words: {
      "Weeknights can be hectic.": [0, 600, 840, 1220],
      "Well, Rosa, you've cooked here before.": [0, 600, 900, 1000, 1120, 1300],
    },
    repeats: { "Thank you.": [[0, 100], null] },
    apple: { "Weeknights can be hectic.": true },
  }
  const cuts: Span[] = [
    [0, 5],
    [937.3, 938.75],
  ]
  const result = cutTrimmed({ sentences, words, cuts, priorCuts })

  it("moves every line by what was cut before it and pulls a time inside a cut onto its start", () => {
    assert.deepEqual(result.sentences.map(seconds), [
      [0.44, 7.58],
      [931, 932.3],
      [932.3, 934.09],
      [943.55, 944.55],
      [953.55, 954.55],
    ])
    assert.deepEqual(
      result.sentences.map(s => s.text),
      sentences.map(s => s.text),
    )
  })

  it("re-times the words of a line whose start fell inside a cut, and leaves the rest alone", () => {
    assert.deepEqual(result.words!.words!["Well, Rosa, you've cooked here before."], [0, 490, 790, 890, 1010, 1190])
    assert.deepEqual(result.words!.words!["Weeknights can be hectic."], [0, 600, 840, 1220])
    assert.deepEqual(result.words!.repeats, { "Thank you.": [[0, 100], null] })
    assert.equal(result.words!.whisperModel, "large")
    assert.deepEqual(result.words!.apple, { "Weeknights can be hectic.": true })
  })

  it("adds the cuts to adCuts on the delivered timeline, merged where they touch", () => {
    assert.deepEqual(result.adCuts, [
      [0, 106.96],
      [1038.96, 1169.96],
      [1170.26, 1171.71],
      [1699.96, 1723.686],
    ])
    assert.ok(Math.abs(totalCutSeconds(result.adCuts) - totalCutSeconds(priorCuts) - 6.45) < 0.001)
  })

  it("merges a cut that starts on an earlier seam into that seam's range", () => {
    const { adCuts } = cutTrimmed({ sentences, words, cuts: [[937, 938.75]], priorCuts })
    assert.deepEqual(adCuts, [
      [0, 101.96],
      [1038.96, 1171.71],
      [1699.96, 1723.686],
    ])
  })

  it("works without word times", () => {
    assert.equal(cutTrimmed({ sentences, words: null, cuts, priorCuts }).words, null)
  })

  it("refuses a cut that would swallow a whole line", () => {
    assert.throws(
      () => cutTrimmed({ sentences, words, cuts: [[949, 952]], priorCuts }),
      /would remove a whole line: «Thank you\.»/,
    )
  })

  it("refuses overlapping cuts", () => {
    assert.throws(
      () =>
        cutTrimmed({
          sentences,
          words,
          cuts: [
            [10, 20],
            [15, 25],
          ],
          priorCuts,
        }),
      /overlap/,
    )
  })
})

describe("cutTrimmed, where a cut meets lines, repeats and earlier seams", () => {
  const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
  const seconds = s => [timestampToSeconds(s.startTime), timestampToSeconds(s.endTime)]
  const priorCuts: Span[] = [[100, 200]]
  const sentences = [row(10, 12, "Thank you."), row(20, 26, "One two three four."), row(29, 31, "Thank you.")]
  const words: WordsFile = {
    words: { "One two three four.": [0, 2000, 3000, 5000] },
    repeats: {
      "Thank you.": [
        [0, 500],
        [0, 1500],
      ],
    },
  }

  it("re-times only the occurrence of a repeated line that a cut runs through", () => {
    const result = cutTrimmed({ sentences, words, cuts: [[30, 30.5]], priorCuts })
    assert.deepEqual(result.words!.repeats!["Thank you."], [
      [0, 500],
      [0, 1000],
    ])
    assert.deepEqual(result.sentences.map(seconds).at(-1), [29, 30.5])
  })

  it("pulls words inside a cut onto it and moves the words after it, in a line that starts before it", () => {
    const result = cutTrimmed({ sentences, words, cuts: [[21.5, 23.5]], priorCuts })
    assert.deepEqual(result.words!.words!["One two three four."], [0, 1500, 1500, 3000])
    assert.deepEqual(result.sentences.map(seconds)[1], [20, 24])
  })

  it("swallows an earlier cut whole when a new one spans its seam", () => {
    const { adCuts } = cutTrimmed({ sentences, words, cuts: [[99, 101]], priorCuts })
    assert.deepEqual(adCuts, [[99, 201]])
  })

  it("merges a cut that ends on an earlier seam into that seam's range", () => {
    const { adCuts } = cutTrimmed({ sentences, words, cuts: [[98, 100]], priorCuts })
    assert.deepEqual(adCuts, [[98, 200]])
  })
})

describe("cutTrimmed with joins, removing the whole lines between two sentences", () => {
  const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
  const seconds = s => [timestampToSeconds(s.startTime), timestampToSeconds(s.endTime)]
  const sentences = [
    row(0, 10, "Before the read."),
    row(10, 20, "We shipped it last week. This episode is brought to you by Acme."),
    row(20, 40, "Acme does everything."),
    row(40, 50, "Thank you."),
    row(50, 60, "Visit acme.com. So back to the story."),
    row(60, 70, "Thank you."),
    row(70, 80, "The end."),
  ]
  const words: WordsFile & { whisperModel: string } = {
    whisperModel: "large",
    words: {
      "Before the read.": [0, 300, 600],
      "We shipped it last week. This episode is brought to you by Acme.": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      "Acme does everything.": [0, 500, 900],
      "Visit acme.com. So back to the story.": [0, 1, 2, 3, 4, 5, 6, 7],
      "The end.": [0, 400],
    },
    repeats: {
      "Thank you.": [
        [0, 300],
        [0, 200],
      ],
    },
    apple: { "Acme does everything.": true, "Thank you.": [0, 1], "The end.": true },
  }
  const joins: CutJoin[] = [
    {
      cut: [14.5, 52.5],
      before: { line: 1, text: "We shipped it last week." },
      after: { line: 4, text: "So back to the story." },
    },
  ]
  const result = cutTrimmed({ sentences, words, cuts: [[14.5, 52.5]], priorCuts: [], joins })

  it("drops the lines between, rewrites the two either side and makes them meet at the seam", () => {
    assert.deepEqual(
      result.sentences.map(s => s.text),
      ["Before the read.", "We shipped it last week.", "So back to the story.", "Thank you.", "The end."],
    )
    assert.deepEqual(result.sentences.map(seconds), [
      [0, 10],
      [10, 14.5],
      [14.5, 22],
      [22, 32],
      [32, 42],
    ])
  })

  it("says which lines went and which were rewritten", () => {
    assert.deepEqual(
      result.dropped.map(d => d.line),
      [2, 3],
    )
    assert.deepEqual(result.retexted, [
      { line: 1, from: sentences[1].text, to: "We shipped it last week." },
      { line: 4, from: sentences[4].text, to: "So back to the story." },
    ])
  })

  it("removes word times of dropped lines, keeps those of a rewritten line's part outside the cut, and moves a repeat said once more back to words", () => {
    assert.deepEqual(result.words!.words, {
      "Before the read.": [0, 300, 600],
      "We shipped it last week.": [0, 1, 2, 3, 4],
      "Thank you.": [0, 200],
      "The end.": [0, 400],
    })
    assert.equal(result.words!.repeats, undefined)
    assert.deepEqual(result.words!.apple, { "Thank you.": true, "The end.": true })
    assert.equal(result.words!.whisperModel, "large")
  })

  it("keeps a repeated line's occurrences in order when one of three goes", () => {
    const three = [...sentences.slice(0, 6), row(65, 68, "Thank you."), sentences[6]]
    const w: WordsFile = {
      words: {},
      repeats: {
        "Thank you.": [
          [0, 300],
          [0, 200],
          [0, 100],
        ],
      },
      apple: { "Thank you.": [2] },
    }
    const r = cutTrimmed({ sentences: three, words: w, cuts: [[14.5, 52.5]], priorCuts: [], joins })
    assert.deepEqual(r.words!.repeats, {
      "Thank you.": [
        [0, 200],
        [0, 100],
      ],
    })
    assert.deepEqual(r.words!.apple, { "Thank you.": [1] })
  })

  it("moves the word times of a line that keeps its text but now starts earlier", () => {
    const r = cutTrimmed({
      sentences,
      words,
      cuts: [[14.5, 49.5]],
      priorCuts: [],
      joins: [
        {
          cut: [14.5, 49.5],
          before: { line: 1, text: "We shipped it last week." },
          after: { line: 4, text: sentences[4].text },
        },
      ],
    })
    assert.deepEqual(r.sentences.map(seconds)[2], [14.5, 25])
    assert.deepEqual(r.words!.words!["Visit acme.com. So back to the story."], [500, 501, 502, 503, 504, 505, 506, 507])
  })

  it("cuts to the start of the file when there is no sentence before", () => {
    const r = cutTrimmed({
      sentences,
      words,
      cuts: [[0, 52.5]],
      priorCuts: [],
      joins: [{ cut: [0, 52.5], before: null, after: { line: 4, text: "So back to the story." } }],
    })
    assert.deepEqual(r.sentences[0], {
      startTime: "00:00:00.000",
      endTime: "00:00:07.500",
      text: "So back to the story.",
    })
    assert.equal(r.sentences.length, 3)
  })

  it("refuses a join whose sentence before starts inside the cut", () => {
    assert.throws(
      () =>
        cutTrimmed({
          sentences,
          words,
          cuts: [[9, 52.5]],
          priorCuts: [],
          joins: [
            {
              cut: [9, 52.5],
              before: { line: 1, text: "We shipped it last week." },
              after: { line: 4, text: "So back to the story." },
            },
          ],
        }),
      /line 2 .* starts inside the cut/,
    )
  })

  it("refuses a join whose sentence after ends inside the cut", () => {
    assert.throws(
      () =>
        cutTrimmed({
          sentences,
          words,
          cuts: [[14.5, 71]],
          priorCuts: [],
          joins: [
            {
              cut: [14.5, 71],
              before: { line: 1, text: "We shipped it last week." },
              after: { line: 5, text: "Thank you." },
            },
          ],
        }),
      /line 6 .* ends inside the cut/,
    )
  })

  it("refuses a join whose sentence no longer reads as the plan says, rather than overwriting a correction", () => {
    for (const [side, text] of [
      ["before", "We shipped it last month."],
      ["after", "So back to the stories."],
      ["before", "We shipped it last weak."],
      ["after", "shipped it last week."],
    ] as const)
      assert.throws(
        () =>
          cutTrimmed({
            sentences,
            words,
            cuts: [[14.5, 52.5]],
            priorCuts: [],
            joins: [
              {
                cut: [14.5, 52.5],
                before: { line: 1, text: side === "before" ? text : "We shipped it last week." },
                after: { line: 4, text: side === "after" ? text : "So back to the story." },
              },
            ],
          }),
        new RegExp(`The sentence ${side}, line ${side === "before" ? 2 : 5} .* does not read «${text}»`),
      )
  })
})

describe("keptPart", () => {
  it("names a part that is the whole line, or its start or end at a word boundary, and nothing else", () => {
    const line = "It is scarier than ever. This season's sponsor is DX."
    assert.equal(keptPart(line, line), "whole")
    assert.equal(keptPart(line, "It is scarier than ever."), "before")
    assert.equal(keptPart(line, "This season's sponsor is DX."), "after")
    assert.equal(keptPart(line, "It is scar"), null)
    assert.equal(keptPart(line, "season's sponsor is DX"), null)
    assert.equal(keptPart(line, "It is scarier than ever. "), null)
    assert.equal(keptPart(line, "It is scarier than never."), null)
  })
})
