import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  CAN_CUT,
  NO_SAFE_CUT,
  TWO_CUTS,
  appleAds,
  cutProblems,
  edgeGaps,
  judgeProposal,
  mixedByApple,
  parseAdCheckArgs,
  parseRanges,
  placeSeams,
  proposalPlan,
  scanLines,
  shippedJoins,
  shippedSimulator,
  simulateCut,
  splitAtWords,
  verdictProblems,
} from "./ad-check.ts"
import { cutTrimmed } from "./ad-cuts.ts"
import type { Span } from "./silence.ts"
import { type Cue, secondsToTimestamp } from "./vtt-to-sentences.ts"

const TEXTS = [
  "Hello and welcome to the show everyone, it is good to have you here today.",
  "We are talking about making good habits stick for the whole year.",
  "This episode is brought to you by Acme rockets and nobody else.",
  "Acme makes the best rockets for coyotes chasing birds anywhere.",
  "Visit acme.com slash coyote for ten percent off your first order.",
  "Now back to the episode with our wonderful guest right here.",
  "So tell me how you first got started building model rockets.",
  "I started building rockets when I was only twelve years old.",
  "My father had a workshop full of old engines and spare parts.",
  "That was where I learned almost everything I know about flight.",
]

const LINE_SECONDS = 4
const PAUSE = 0.6

const linesOf = (texts: readonly string[]): Cue[] =>
  texts.map((text, i) => ({ start: i * LINE_SECONDS, end: i * LINE_SECONDS + LINE_SECONDS - PAUSE, text }))

const wordsOf = (lines: readonly Cue[]) =>
  lines.flatMap(l => {
    const words = l.text.split(/\s+/)
    const step = (l.end - l.start) / words.length
    return words.map((text, k) => ({ text, start: l.start + k * step, end: l.start + (k + 1) * step }))
  })

const pausesOf = (lines: readonly Cue[]): Span[] => lines.slice(1).map((l, i) => [lines[i].end, l.start])

const hearing =
  (lines: readonly Cue[]) =>
  ([from, to]: Span) => ({
    words: wordsOf(lines).filter(w => w.end > from && w.start < to),
    silence: [{ level: "-38dB", ranges: pausesOf(lines).filter(([a, b]) => b > from && a < to) }],
  })

function propose(texts: readonly string[], spec: string, { mixed = [] as number[], appleMixed = [] as number[] } = {}) {
  const lines = linesOf(texts)
  const duration = lines.at(-1)!.end + 1
  const ranges = parseRanges(spec, lines.length)
  const plan = proposalPlan(lines, ranges, duration)
  const placed = placeSeams(plan, hearing(lines))
  return judgeProposal({
    lines,
    cues: lines,
    ranges,
    placed,
    mixed: new Set(mixed),
    appleMixed: new Set(appleMixed),
  })
}

describe("scanLines", () => {
  it("finds ad phrases and web addresses with the line, time and text", () => {
    const hits = scanLines(linesOf(TEXTS))
    assert.deepEqual(
      hits.map(h => [h.line, h.start, h.phrases.length > 0, h.urls]),
      [
        [3, 8, true, []],
        [5, 16, true, ["acme.com slash coyote"]],
        [6, 20, true, []],
      ],
    )
    assert.equal(hits[0].text, TEXTS[2])
  })

  it("does not read normal speech about Codewell as a promo code", () => {
    const hits = scanLines(linesOf(["I use Codewell every day.", "Use code LISTEN at checkout for a discount."]))
    assert.deepEqual(
      hits.map(h => h.line),
      [2],
    )
  })

  it("reads the sponsor lead-ins DAI ads open and close with", () => {
    const said = [
      "Now a word from our sponsors.",
      "Their support covers the cost of production, allowing us to bring you this episode free of charge.",
      "This podcast is sponsored by Acme.",
      "We'll be right back to finish our conversation.",
      "Go to restwell.com for up to 30% off mattresses, plus get an extra 50% off with promo code LISTEN.",
      "Support for this show comes from Acme.",
    ]
    assert.equal(scanLines(linesOf(said)).filter(h => h.phrases.length).length, said.length)
  })

  it("reads the lead-ins and addresses of a host-read sponsor message", () => {
    const said = [
      "Real quick message and then we can jump back into it.",
      "Now on to the episode.",
      "Now onto the episode.",
    ]
    assert.equal(scanLines(linesOf(said)).filter(h => h.phrases.length).length, said.length)
    const urls = scanLines(
      linesOf(["So head to builder.club slash Acme to connect your agent today.", "Visit acme.dev slash grow."]),
    )
    assert.deepEqual(
      urls.map(h => h.urls),
      [["builder.club slash Acme"], ["acme.dev slash grow"]],
    )
  })

  it("reads a spelled-out address as one", () => {
    const [hit] = scanLines(linesOf(["That's R-O-C-K-E-T dot com."]))
    assert.deepEqual(hit.urls, ["R-O-C-K-E-T dot com"])
  })
})

describe("edgeGaps", () => {
  it("measures the silence before the first line and after the last against the audio", () => {
    assert.deepEqual(edgeGaps(linesOf(TEXTS), 45), { head: 0, tail: 5.6 })
  })
})

describe("appleAds", () => {
  const ours = linesOf(TEXTS.filter((_, i) => i < 2 || i > 5))
  const apple = [
    ...linesOf(TEXTS.slice(0, 2)),
    { start: 8, end: 10, text: "Support for this show comes from Zoom Motors and their brand new electric cars." },
    { start: 10, end: 12, text: "Learn more at zoommotors.com today and book your own test drive." },
    ...linesOf(TEXTS.slice(6)).map(l => ({ ...l, start: l.start + 4, end: l.end + 4 })),
  ]

  it("says between which of our lines each ad only Apple has sits, and that those two lines are adjacent", () => {
    const [ad] = appleAds(apple, ours)
    assert.equal(ad.inOurs, null)
    assert.deepEqual([ad.before?.line, ad.after?.line, ad.adjacent], [2, 3, true])
    assert.match(ad.sentences.join(" "), /Zoom Motors/)
  })

  it("calls an ad not adjacent when the line before it comes after the line after it in our copy", () => {
    const reordered = linesOf([...TEXTS.slice(6), ...TEXTS.slice(0, 2)])
    const [ad] = appleAds(apple, reordered)
    assert.deepEqual([ad.before?.line, ad.after?.line, ad.adjacent], [6, 1, false])
  })

  it("says so when our copy holds the same ad", () => {
    const [ad] = appleAds(apple, linesOf([...TEXTS.slice(0, 2), apple[2].text, apple[3].text, ...TEXTS.slice(6)]))
    assert.equal(ad.inOurs, 3)
  })
})

describe("mixedByApple", () => {
  it("does not call a line mixed when Apple has the same ad there, a word or two transcribed differently", () => {
    const lines = linesOf(TEXTS)
    const ranges = parseRanges("3-6", lines.length)
    const apple = linesOf(TEXTS.map(t => t.replace("wonderful", "wonderfull")))
    assert.deepEqual(mixedByApple(lines, ranges, apple), [])
  })
})

describe("parseRanges", () => {
  it("reads 1-based inclusive ranges into 0-based ones", () => {
    assert.deepEqual(parseRanges("3-6,9", 10), [
      { first: 2, last: 5 },
      { first: 8, last: 8 },
    ])
  })

  it("reads a range that starts at a word inside its first line", () => {
    assert.deepEqual(parseRanges("545:This-551", 600), [{ first: 544, last: 550, fromWord: "This" }])
  })

  it("refuses ranges past the captions, backwards or overlapping", () => {
    assert.throws(() => parseRanges("3-11", 10))
    assert.throws(() => parseRanges("6-3", 10))
    assert.throws(() => parseRanges("3-6,5-7", 10))
  })
})

describe("judgeProposal", () => {
  it("clears an ad whose seams land on the pauses either side of exactly its lines", () => {
    const judged = propose(TEXTS, "3-6")
    assert.equal(judged.verdict, CAN_CUT)
    assert.deepEqual(judged.reasons, [])
    const [[start, end]] = judged.cuts
    assert.ok(start > linesOf(TEXTS)[1].end && start < linesOf(TEXTS)[2].start)
    assert.ok(end > linesOf(TEXTS)[5].end && end < linesOf(TEXTS)[6].start)
  })

  it("does not clear an ad whose last line also holds episode words the session marked", () => {
    const judged = propose(TEXTS, "3-6", { mixed: [5] })
    assert.notEqual(judged.verdict, CAN_CUT)
    assert.match(judged.reasons.join("\n"), /line 6 also holds episode words/)
  })

  it("does not clear an ad whose last line holds a trigram of Apple's episode text", () => {
    const mixedLine = "Now back to the episode so tell me how you first got started building model rockets."
    const texts = [...TEXTS.slice(0, 5), mixedLine, ...TEXTS.slice(7)]
    const lines = linesOf(texts)
    const ranges = parseRanges("3-6", lines.length)
    const apple = linesOf([...TEXTS.slice(0, 2), ...TEXTS.slice(6)])
    const appleMixed = mixedByApple(lines, ranges, apple)
    assert.deepEqual(appleMixed, [5])
    const judged = propose(texts, "3-6", { appleMixed })
    assert.notEqual(judged.verdict, CAN_CUT)
    assert.match(judged.reasons.join("\n"), /line 6 also holds episode words \(Apple/)
  })

  it("offers cutting to the start or the end of the mixed line, recommending the one that leaves the ad words in", () => {
    const judged = propose(TEXTS, "3-6", { mixed: [5] })
    assert.equal(judged.verdict, TWO_CUTS)
    assert.deepEqual(
      judged.plans.map(p => p.choices.map(c => [c.edge, c.keeps, c.removes])),
      [[["end", 5, null]], [["end", null, 5]]],
    )
    assert.deepEqual(judged.plans.find(p => p.recommended)?.keeps, [5])
  })

  it("offers two combinations when two seams fail, recommending the one that keeps both lines over the one cutting both", () => {
    const judged = propose(TEXTS, "3-6", { mixed: [2, 5] })
    assert.equal(judged.verdict, TWO_CUTS)
    assert.deepEqual(
      judged.plans.map(p => p.keeps),
      [[2, 5], []],
    )
    assert.deepEqual(judged.plans.find(p => p.recommended)?.keeps, [2, 5])
  })

  it("gives no safe cut when three seams fail", () => {
    const judged = propose(TEXTS, "3-4,6-8", { mixed: [2, 3, 5] })
    assert.equal(judged.verdict, NO_SAFE_CUT)
    assert.deepEqual(judged.plans, [])
    assert.match(judged.reasons.join("\n"), /3 seams fail/)
  })

  it("gives no safe cut when the only line of an ad also holds episode words", () => {
    const judged = propose(TEXTS, "3", { mixed: [2] })
    assert.equal(judged.verdict, NO_SAFE_CUT)
  })

  it("does not clear a seam placed inside a line rather than between two", () => {
    const lines = linesOf(TEXTS)
    const ranges = parseRanges("3-6", lines.length)
    const placed = placeSeams(proposalPlan(lines, ranges, 41), hearing(lines))
    const [start, end] = placed.seams
    const moved = {
      cut: start.cut,
      edge: start.edge,
      boundary: start.boundary,
      window: start.window,
      at: 8.9,
      gap: [8.8, 9] as Span,
      between: ["This", "episode"] as [string, string],
      silence: [8.85, 8.95] as Span,
      level: "-38dB",
    }
    const inside = { ...placed, seams: [moved, end] }
    const judged = judgeProposal({
      lines,
      cues: lines,
      ranges,
      placed: inside,
      mixed: new Set(),
      appleMixed: new Set(),
    })
    assert.notEqual(judged.verdict, CAN_CUT)
    assert.match(
      judged.reasons.join("\n"),
      /the seam at the start of line 3 falls between «This» and «episode», not where line 2 and line 3 meet/,
    )
  })

  it("does not clear a seam it could not place on a pause", () => {
    const lines = linesOf(TEXTS)
    const ranges = parseRanges("3-6", lines.length)
    const placed = placeSeams(proposalPlan(lines, ranges, 41), () => ({ words: [], silence: [] }))
    const judged = judgeProposal({ lines, cues: lines, ranges, placed, mixed: new Set(), appleMixed: new Set() })
    assert.notEqual(judged.verdict, CAN_CUT)
    assert.match(judged.reasons.join("\n"), /found no pause/)
  })
})

describe("--propose --shipped", () => {
  const rowsOf = (lines: readonly Cue[]) =>
    lines.map(l => ({ startTime: secondsToTimestamp(l.start), endTime: secondsToTimestamp(l.end), text: l.text }))
  const offsetsOf = (l: Cue) => {
    const n = l.text.split(/\s+/).length
    return Array.from({ length: n }, (_, k) => Math.round((k * (l.end - l.start) * 1000) / n))
  }
  const timesOf = (lines: readonly Cue[]) => ({ words: Object.fromEntries(lines.map(l => [l.text, offsetsOf(l)])) })
  const shipped = (
    lines: readonly Cue[],
    spec: string,
    hearFrom: readonly Cue[] = lines,
    words: { words: Record<string, number[]> } = timesOf(lines),
  ) => {
    const split = splitAtWords(lines, parseRanges(spec, lines.length), words)
    const placed = placeSeams(proposalPlan(split.lines, split.ranges, lines.at(-1)!.end + 1), hearing(hearFrom))
    const judged = judgeProposal({
      lines: split.lines,
      cues: [],
      ranges: split.ranges,
      placed,
      mixed: new Set(),
      appleMixed: new Set(),
      simulate: shippedSimulator(rowsOf(lines), split),
      tool: "retrim.ts --sponsors",
    })
    return { split, judged, words, joins: shippedJoins(split, judged.cuts, []) }
  }

  it("judges an ad on the captions as they are now and joins the two lines either side as they read", () => {
    const lines = linesOf(TEXTS)
    const { judged, joins } = shipped(lines, "3-6")
    assert.equal(judged.verdict, CAN_CUT)
    assert.deepEqual(
      joins.map(j => [j.before, j.after]),
      [
        [
          { line: 1, text: TEXTS[1] },
          { line: 6, text: TEXTS[6] },
        ],
      ],
    )
    const cut = cutTrimmed({ sentences: rowsOf(lines), words: null, cuts: judged.cuts, joins })
    assert.deepEqual(
      cut.dropped.map(d => d.line),
      [2, 3, 4, 5],
    )
    assert.deepEqual(cut.retexted, [])
  })

  it("says a cut fails when its lines either side would not survive retrim.ts --sponsors", () => {
    const lines = linesOf(TEXTS)
    const split = splitAtWords(lines, parseRanges("3-6", lines.length), null)
    const sim = shippedSimulator(rowsOf(lines), split)
    assert.deepEqual(sim([[7.6, 23.7]]), { removed: [2, 3, 4, 5], added: [], warnings: [] })
    assert.match(sim([[3, 23.7]]).warnings.join("\n"), /starts inside the cut/)
  })

  it("cuts from a word inside a line: the seam lands between that word and the one before, and the line keeps its start", () => {
    const mixed = `${TEXTS[1]} ${TEXTS[2]}`
    const texts = [TEXTS[0], mixed, ...TEXTS.slice(3)]
    const lines = linesOf(texts)
    const at = lines[1].start + 2
    const head = { start: lines[1].start, end: at - PAUSE, text: TEXTS[1] }
    const tail = { start: at, end: lines[1].end, text: TEXTS[2] }
    const words = timesOf(lines)
    words.words[mixed] = [...offsetsOf(head), ...offsetsOf(tail).map(o => o + 2000)]
    const split = splitAtWords(lines, parseRanges("2:This-5", lines.length), words)
    assert.deepEqual(
      split.lines.slice(1, 3).map(l => [l.text, l.start, l.end]),
      [
        [TEXTS[1], lines[1].start, at],
        [TEXTS[2], at, lines[1].end],
      ],
    )
    assert.deepEqual(split.ranges, [{ first: 2, last: 5 }])
    const heard = split.lines.map((l, i) => (i === 1 ? { ...l, end: l.end - PAUSE } : l))
    const { judged, joins } = shipped(lines, "2:This-5", heard, words)
    assert.equal(judged.verdict, CAN_CUT)
    const [[start]] = judged.cuts
    assert.ok(start > at - PAUSE && start <= at, `${start} lies between «year.» and «This»`)
    assert.deepEqual(joins[0].before, { line: 1, text: TEXTS[1] })
    assert.deepEqual(joins[0].after, { line: 5, text: TEXTS[6] })
    const cut = cutTrimmed({ sentences: rowsOf(lines), words, cuts: judged.cuts, joins })
    assert.deepEqual(cut.retexted, [{ line: 1, from: mixed, to: TEXTS[1] }])
    assert.deepEqual(cut.words!.words![TEXTS[1]], offsetsOf(head))
  })

  it("refuses a word the line does not hold, or a line with no word times", () => {
    const lines = linesOf(TEXTS)
    const words = { words: Object.fromEntries(lines.map(l => [l.text, offsetsOf(l)])) }
    assert.throws(() => splitAtWords(lines, parseRanges("3:Zebra-6", lines.length), words), /no word «Zebra»/)
    assert.throws(() => splitAtWords(lines, parseRanges("3:Acme-6", lines.length), { words: {} }), /no word times/)
  })
})

describe("simulateCut", () => {
  it("names the lines retrim.ts --cut would drop, and any line it would split", () => {
    const lines = linesOf(TEXTS)
    assert.deepEqual(simulateCut(lines, lines, [[7.6, 23.7]]), { removed: [2, 3, 4, 5], added: [], warnings: [] })
    const cues = [
      { start: 0, end: 4, text: `${TEXTS[0]} We are talking` },
      { start: 4, end: 7.4, text: "about making good habits stick for the whole year." },
      ...lines.slice(2),
    ]
    const split = simulateCut(cues, lines, [[4.5, 23.7]])
    assert.deepEqual(split.removed, [1, 2, 3, 4, 5])
    assert.deepEqual(split.added, ["We are talking"])
  })

  it("is not thrown by caption lines corrected since whisper wrote them", () => {
    const lines = linesOf(TEXTS)
    const corrected = lines.map((l, i) => (i === 8 ? { ...l, text: l.text.replace("engines", "engine") } : l))
    assert.deepEqual(simulateCut(lines, corrected, [[7.6, 23.7]]).removed, [2, 3, 4, 5])
  })
})

describe("verdictProblems", () => {
  const clean = { edges: { head: 0, tail: 0.4 }, hits: [], appleAds: null, appleOk: [] }

  it("lets none through on clean captions", () => {
    assert.deepEqual(verdictProblems({ ...clean, notAd: [] }), [])
  })

  it("refuses none when the tail is silent for more than 30 seconds", () => {
    assert.match(
      verdictProblems({ ...clean, edges: { head: 0, tail: 31 }, notAd: [] }).join(),
      /the end has 31s .*more than 30s/,
    )
  })

  it("refuses none while an ad phrase is not named with --not-ad, and a --not-ad line that is not a hit", () => {
    const hits = scanLines(linesOf(TEXTS))
    assert.match(verdictProblems({ ...clean, hits, notAd: [3, 5] }).join(), /line 6 /)
    assert.deepEqual(verdictProblems({ ...clean, hits, notAd: [3, 5, 6] }), [])
    assert.match(verdictProblems({ ...clean, hits, notAd: [3, 5, 6, 8] }).join(), /--not-ad line 8 /)
  })

  it("refuses none while an Apple ad not adjacent or not located in our copy is not named with --apple-ok", () => {
    const at = (adjacent: boolean | null) => ({
      start: 0,
      end: 1,
      sentences: [],
      hits: ["sponsored by"],
      inOurs: null,
      before: null,
      after: null,
      adjacent,
    })
    const appleAds = [at(true), at(false), at(null)]
    const refused = verdictProblems({ ...clean, notAd: [], appleAds }).join()
    assert.match(refused, /--apple-ok 2/)
    assert.match(refused, /--apple-ok 3/)
    assert.deepEqual(verdictProblems({ ...clean, notAd: [], appleAds, appleOk: [2, 3] }), [])
    assert.match(
      verdictProblems({ ...clean, notAd: [], appleAds, appleOk: [1, 2, 3] }).join(),
      /--apple-ok 1: Apple ad 1 /,
    )
  })
})

describe("cutProblems", () => {
  const lines = linesOf(TEXTS)
  const judged = propose(TEXTS, "3-6", { mixed: [5] })
  const keep = judged.plans.find(p => p.keeps.includes(5))!
  const proposal = {
    lines,
    ranges: parseRanges("3-6", lines.length),
    cuts: judged.cuts,
    plans: judged.plans,
    verdict: judged.verdict,
  }

  it("accepts the cut the session chose when retrim removed exactly the lines it said", () => {
    const texts = TEXTS.filter((_, i) => i < 2 || i > 4)
    assert.deepEqual(cutProblems({ proposal, adCuts: keep.cuts, texts, warnings: [] }), [])
  })

  it("accepts each combination it offered for two failing seams, and no other", () => {
    const both = propose(TEXTS, "3-6", { mixed: [2, 5] })
    const offered = { ...proposal, cuts: both.cuts, plans: both.plans, verdict: both.verdict }
    for (const p of both.plans) {
      const texts = TEXTS.filter((_, i) => i < 2 || i > 5 || p.keeps.includes(i))
      assert.deepEqual(cutProblems({ proposal: offered, adCuts: p.cuts, texts, warnings: [] }), [])
    }
    const [kept, cut] = both.plans
    const texts = TEXTS.filter((_, i) => i < 2 || i > 5 || i === 2)
    for (const other of [[[kept.cuts[0][0], cut.cuts[0][1]]], [[kept.cuts[0][0], kept.cuts[0][1] + 1]]] as Span[][])
      assert.match(
        cutProblems({ proposal: offered, adCuts: other, texts, warnings: [] }).join(),
        /not a cut --propose offered/,
      )
  })

  it("refuses a cut that was not proposed, or lines removed other than the proposal's", () => {
    assert.match(
      cutProblems({ proposal, adCuts: [[1, 30]], texts: TEXTS, warnings: [] }).join(),
      /not a cut --propose offered/,
    )
    const adCuts = keep.cuts
    const texts = TEXTS.filter((_, i) => i < 2 || i > 5)
    assert.match(cutProblems({ proposal, adCuts, texts, warnings: [] }).join(), /line 6 /)
    const spans = "Episode line spans a whole cut, so it still holds what was cut: «x»"
    assert.match(
      cutProblems({ proposal, adCuts, texts: TEXTS.filter((_, i) => i < 2 || i > 4), warnings: [spans] }).join(),
      /still holds/,
    )
  })
})

describe("parseAdCheckArgs", () => {
  it("takes --not-ad and --mixed lines repeated, comma-separated or space-separated", () => {
    const args = parseAdCheckArgs(["ep", "--verdict", "none", "--not-ad", "12", "40,41", "--not-ad", "50"])
    assert.deepEqual([args.slug, args.verdict, args.notAd], ["ep", "none", [12, 40, 41, 50]])
    assert.deepEqual(parseAdCheckArgs(["ep", "--propose", "3-6", "--mixed", "6"]).mixed, [6])
    assert.deepEqual(parseAdCheckArgs(["ep", "--verdict", "none", "--apple-ok", "2,4"]).appleOk, [2, 4])
    assert.throws(() => parseAdCheckArgs(["ep", "--verdict", "cut", "--apple-ok", "2"]))
  })

  it("refuses an unknown verdict, --mixed without --propose, and --propose with --verdict", () => {
    assert.throws(() => parseAdCheckArgs(["ep", "--verdict", "maybe"]))
    assert.throws(() => parseAdCheckArgs(["ep", "--mixed", "6"]))
    assert.throws(() => parseAdCheckArgs(["ep", "--propose", "3-6", "--verdict", "cut"]))
  })

  it("takes --shipped only with --propose on the episode's own files, and a range from a word only with --shipped", () => {
    assert.equal(parseAdCheckArgs(["ep", "--propose", "545:This-551", "--shipped"]).shipped, true)
    assert.throws(() => parseAdCheckArgs(["ep", "--shipped"]))
    assert.throws(() => parseAdCheckArgs(["ep", "--propose", "3-6", "--shipped", "--captions", "source"]))
    assert.throws(() => parseAdCheckArgs(["ep", "--propose", "545:This-551"]))
  })
})
