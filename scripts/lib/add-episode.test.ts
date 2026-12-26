import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  STEPS,
  adoptAdVerdict,
  claudeMissingStep,
  commitBlockers,
  decodeProblems,
  heardStretch,
  hearingWindow,
  ingestSignals,
  keepsLocalBackup,
  lateStarts,
  mismatchJudgments,
  missedContext,
  nextStep,
  placeLeftAds,
  readContext,
  resumeState,
  retextBatch,
  retextResult,
  retimeSignals,
  reviewPicks,
  runawayJudgment,
  selectedRecord,
  sponsorFacts,
  sponsorsToCut,
  strayEntries,
  trimPlan,
  uncaptionedSpeech,
  unheardTail,
  unsettled,
  withoutTail,
} from "./add-episode.ts"
import type { StepState } from "./add-episode.ts"
import { largeMoveLine } from "./retime-captions.ts"
import { secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

describe("ingestSignals", () => {
  it("reads the slug ingest settled on", () => {
    assert.equal(
      ingestSignals("▸ showId=1 trackId=2\n▸ slug=mourning-the-death-of-code\n").slug,
      "mourning-the-death-of-code",
    )
  })

  it("treats every way the ads were left in as a stop", () => {
    const log = [
      "⚠  Self-check failed (delta 27.25s > tolerance 3s); skipping the trim. Handle it later with scripts/retrim.ts --cut",
      "⚠  No ad ranges detected; skipping the trim",
      "⚠  DAI detected but no master VTT is available as a reference; skipping the trim.",
    ].join("\n")

    assert.equal(ingestSignals(log).adsNotCut.length, 3)
    assert.match(ingestSignals(log).adsNotCut[0], /^Self-check failed/)
  })

  it("reads where ingest restarted a runaway decode, and nothing for a decode that never ran away", () => {
    const log = '▸ slug=x\n▸ redecoded after a runaway [{"onset":77.68,"prefix":"Dana Whitlow: ","offset":75.68}]\n'
    assert.deepEqual(ingestSignals(log).redecoded, [{ onset: 77.68, prefix: "Dana Whitlow: ", offset: 75.68 }])
    assert.equal(ingestSignals(log).runaway, null)
    assert.equal(ingestSignals("▸ slug=x\n").redecoded, null)
  })

  it("reads a runaway decode that could not be rescued", () => {
    const runaway = {
      onset: 75.68,
      prefix: "Dana Whitlow: ",
      reason: "not-later",
      restarts: [{ onset: 77.68, prefix: "Dana Whitlow: ", offset: 75.68 }],
    }
    const log = `▸ slug=x\n⚠  decode ran away and could not be rescued ${JSON.stringify(runaway)}\n`
    assert.deepEqual(ingestSignals(log).runaway, runaway)
    assert.equal(ingestSignals(log).redecoded, null)
    assert.equal(
      runawayJudgment(runaway),
      `decode ran away: from 77.68s of the original audio every line gains "Dana Whitlow: "; restarting 1× did not help`,
    )
    assert.equal(
      runawayJudgment({ onset: 1.5, prefix: "Owen Pratt: ", reason: "at-start", restarts: [] }),
      'decode ran away: from 1.5s of the original audio every line gains "Owen Pratt: "; it starts within the first 2 seconds, so there is nothing to restart from',
    )
  })

  it("collects seams the publisher transcript says are broken, and nothing when they are continuous", () => {
    const broken = "⚠  Seam at 00:12:01.000 (delivered 700.00s → 760.00s) is missing: «and then we»\n"
    const fine = "▸ seams: all 3 continuous with the publisher transcript\n"

    assert.deepEqual(ingestSignals(broken).seams, [
      "Seam at 00:12:01.000 (delivered 700.00s → 760.00s) is missing: «and then we»",
    ])
    assert.deepEqual(ingestSignals(fine).seams, [])
  })

  it("collects the seams that could not be moved onto the audio, apart from the broken ones", () => {
    const log = [
      "⚠  Seam at 1210.92s (ad starts) not aligned: no change from episode to ad in the words around it; left on whisper's cue boundary",
      "   seam 89.96s → 92.58s, in silence 92.38–95.52s at -38dB between «pantrypal.» and «Every»",
    ].join("\n")

    assert.deepEqual(ingestSignals(log).unalignedSeams, [
      "Seam at 1210.92s (ad starts) not aligned: no change from episode to ad in the words around it; left on whisper's cue boundary",
    ])
    assert.deepEqual(ingestSignals(log).seams, [])
  })

  it("counts a line the cut took or left half-cut as a broken seam", () => {
    const log = [
      "⚠  Episode line lies wholly inside a cut and was dropped: «Well, Tomas.»",
      "⚠  Episode line spans a whole cut, so it still holds what was cut: «Gulls circled.»",
      "⚠  Dropped a line the publisher transcript has (0.83): «What do you notice first?»",
      "⚠  Kept a line the publisher transcript lacks (0.00): «Go, go ahead.»",
    ].join("\n")

    assert.equal(ingestSignals(log).seams.length, 3)
  })

  it("keeps the channel-art warning as a note", () => {
    const log = "⚠  channel art: 404 — the card will borrow this episode's cover until you run\n"

    assert.equal(ingestSignals(log).notes.length, 1)
  })
})

describe("decodeProblems", () => {
  const brokenSlice = [
    ["00:09:56.840", "00:10:06.840", "Owen Pratt: Like there's likely a middle ground that we keep"],
    ["00:10:06.840", "00:10:07.840", "Owen Pratt: Yeah."],
    ["00:10:07.840", "00:10:18.840", "Owen Pratt: Either to buy far less often or, you know, we split"],
    ["00:10:18.840", "00:10:19.840", "Owen Pratt: Yeah."],
    ["00:10:19.840", "00:10:27.840", "Owen Pratt: Of actually tasting each batch or simply doing the"],
    ["00:10:27.840", "00:10:28.840", "Owen Pratt: Yeah, yeah."],
    ["00:10:28.840", "00:10:29.840", "Owen Pratt: That tasting round."],
    ["00:10:29.840", "00:10:40.840", "Owen Pratt: I guess it ends up being some mix of those"],
    ["00:10:40.840", "00:10:41.840", "Owen Pratt: Yeah, yeah."],
    ["00:10:41.840", "00:10:47.840", "Owen Pratt: I haven't even tried that myself in my own home"],
    ["00:10:47.840", "00:10:54.840", "Owen Pratt: And we had a supper club last night and nobody could believe"],
    ["00:10:54.840", "00:10:55.840", "Owen Pratt: What are you all cooking for dessert?"],
  ].map(([startTime, endTime, text]) => ({ startTime, endTime, text }))

  it("stops a decode that labels most lines with one speaker and snaps them to one second", () => {
    assert.deepEqual(decodeProblems(brokenSlice), [
      'decode broken: 12 of 12 lines start with "Owen Pratt: "',
      "decode broken: 6 of 12 lines are exactly 1.000s long",
    ])
  })

  const opened = ["Yeah, I think", "So what we did was", "And then", "The way I see it,", "Honestly,", "You know,"]
  const went = [
    "the team tried it on a smaller project first",
    "nobody read the manual",
    "we had to start again in March",
  ]
  const closed = ["and it held up.", "which surprised everyone.", "because the old way was slower.", "so we kept it."]
  const healthyRows = Array.from({ length: 120 }, (_, i) => {
    const start = i * 4
    const length = i % 10 === 0 ? 1 : 3.4 + (i % 5) * 0.12
    return {
      startTime: secondsToTimestamp(start),
      endTime: secondsToTimestamp(start + length),
      text: `${opened[i % 6]} ${went[i % 3]} ${closed[i % 4]}`,
    }
  })

  it("passes a healthy transcript, a whole-second line now and then included", () => {
    assert.deepEqual(decodeProblems(healthyRows), [])
  })
})

describe("trimPlan", () => {
  it("reads the head and tail seconds from an align dry run", () => {
    const log = "   835 lines, audio measured at 3486.70s\n▸ trimming dead air: keep 0.000s → 3475.100s\n"

    assert.deepEqual(trimPlan(log), { head: 0, tail: 11.6 })
  })

  it("reads no dead air as nothing to trim", () => {
    assert.deepEqual(trimPlan("   10 lines, audio measured at 100.00s\n▸ no dead air at either edge\n"), {
      head: 0,
      tail: 0,
    })
  })

  it("throws on output it does not recognise rather than guessing zero", () => {
    assert.throws(() => trimPlan("something else"))
  })
})

describe("retextBatch", () => {
  const captions = {
    episodes: [
      {
        slug: "s",
        lines: [
          { line: 1, text: "Cloud Code", to: "Claude Code", verdict: "auto", zhFollows: true },
          { line: 2, text: "slime here", to: "slimy here", verdict: "ask", zhFollows: false },
          { line: 3, text: "x", to: "y", verdict: "manual", zhFollows: false },
          { line: 4, text: "a", to: "b", verdict: "drop", zhFollows: false },
        ],
      },
    ],
  }

  it("takes every auto and ask line with Claude's proposal", () => {
    assert.deepEqual(retextBatch(captions, "s"), [
      { line: 1, from: "Cloud Code", to: "Claude Code", dropTranslation: true },
      { line: 2, from: "slime here", to: "slimy here", dropTranslation: false },
    ])
  })

  it("returns nothing for a slug the check did not cover", () => {
    assert.deepEqual(retextBatch(captions, "other"), [])
  })
})

describe("retextResult", () => {
  it("reads the counts off the summary line", () => {
    const log =
      "\napplied 36 · orphan 0 · refused 1 · unchecked 0 · translations dropped 15 · word times dropped 9\n✓ written: 36 line(s). Next:\n"

    assert.deepEqual(retextResult(log), {
      applied: 36,
      orphan: 0,
      refused: 1,
      unchecked: 0,
      translationsDropped: 15,
      wordTimesDropped: 9,
    })
  })

  it("throws when the summary line is missing", () => {
    assert.throws(() => retextResult("✗ refusing to write: a timestamp moved"))
  })
})

describe("retimeSignals", () => {
  const log = [
    "   398 lines, 391 of them timed",
    "   0 line(s) currently have words past their own end — those words never light",
    "   212 line(s) move",
    "   median move 180ms, largest 5140ms",
    '   over 3s: line 75 +5140ms 00:05:36.100 → 00:05:41.240 apple=agrees "And so you can lower the heat."',
    '   over 3s: line 21 -3200ms 00:01:08.520 → 00:01:05.320 apple=none "First question, \\"we\\" have."',
  ].join("\n")

  it("reads how many lines moved and by how much", () => {
    const { moved, medianMs, largestMs } = retimeSignals(log)

    assert.deepEqual({ moved, medianMs, largestMs }, { moved: 212, medianMs: 180, largestMs: 5140 })
  })

  it("reads every move past three seconds with Apple's verdict on it", () => {
    assert.deepEqual(retimeSignals(log).large, [
      {
        line: 75,
        deltaMs: 5140,
        from: "00:05:36.100",
        to: "00:05:41.240",
        apple: "agrees",
        text: "And so you can lower the heat.",
      },
      {
        line: 21,
        deltaMs: -3200,
        from: "00:01:08.520",
        to: "00:01:05.320",
        apple: "none",
        text: 'First question, "we" have.',
      },
    ])
  })

  it("reads exactly what retime.ts prints for a move past three seconds, whatever the line says", () => {
    const moves = [
      {
        index: 74,
        deltaMs: 5140,
        from: "00:05:36.100",
        to: "00:05:41.240",
        apple: "agrees",
        text: "So you can switch.",
      },
      {
        index: 199,
        deltaMs: -3500,
        from: "00:14:38.100",
        to: "00:14:34.600",
        apple: "disagrees",
        text: 'He said "go" → C:\\temp — 好的 apple=none',
      },
    ]
    const printed = ["   2 line(s) move", ...moves.map(largeMoveLine)].join("\n")

    assert.deepEqual(
      retimeSignals(printed).large,
      moves.map(({ index, ...m }) => ({ line: index + 1, ...m })),
    )
  })

  it("reads a run where nothing moved", () => {
    assert.deepEqual(retimeSignals("   10 lines, 10 of them timed\n   0 line(s) move\n"), {
      moved: 0,
      medianMs: 0,
      largestMs: 0,
      large: [],
    })
  })

  it("throws when retime printed no count, rather than reporting zero moves", () => {
    assert.throws(() => retimeSignals("✗ refusing to write"))
  })
})

describe("reviewPicks", () => {
  const spot = {
    picks: [
      { index: 0, start: 0, text: "Welcome.", zh: "欢迎。", reasons: ["edge"] },
      { index: 9, start: 30, text: "Yeah.", zh: "有。", reasons: ["translation-duplicate", "shortest"] },
      { index: 20, start: 60, text: "and then", zh: "然后", reasons: ["fragment"] },
      { index: 40, start: 120, text: "It costs $20.", zh: "要 20 美元。", reasons: ["numeral"] },
      { index: 50, start: 200, text: "Back from the break.", zh: "回来了。", reasons: ["ad-seam"] },
    ],
  }

  it("keeps the translation and fragment picks for Claude to read, and drops what nobody handles", () => {
    assert.deepEqual(
      reviewPicks(spot, { seamsContinuous: true }).map(p => p.index),
      [9, 20],
    )
  })

  it("has Claude read the lines beside a seam only when the publisher transcript could not vouch for it", () => {
    assert.deepEqual(
      reviewPicks(spot, { seamsContinuous: false }).map(p => p.index),
      [9, 20, 50],
    )
  })

  it("never picks an edge, since the trim stops short of every caption line and every word Apple heard", () => {
    assert.ok(!reviewPicks(spot, { seamsContinuous: false }).some(p => p.reasons.includes("edge")))
  })
})

describe("strayEntries", () => {
  const head = [{ slug: "a" }, { slug: "b" }]

  it("allows the one episode being committed", () => {
    assert.deepEqual(strayEntries(head, [...head, { slug: "new" }], "new"), [])
  })

  it("names any other episode the list gained since HEAD, so its row cannot ship without its files", () => {
    assert.deepEqual(strayEntries(head, [...head, { slug: "left-over" }, { slug: "new" }], "new"), ["left-over"])
  })
})

describe("nextStep", () => {
  it("starts at ingest", () => {
    assert.equal(nextStep({ steps: {} }), STEPS[0])
  })

  it("skips what is done and stops at the first step that is not", () => {
    const steps = Object.fromEntries(STEPS.slice(0, 3).map(s => [s, { status: "done" }]))

    assert.equal(nextStep({ steps }), STEPS[3])
  })

  it("stops at a step waiting on a judgement", () => {
    assert.equal(nextStep({ steps: { [STEPS[0]]: { status: "needs-judgment" } } }), null)
  })

  it("is null once every step is done", () => {
    assert.equal(nextStep({ steps: Object.fromEntries(STEPS.map(s => [s, { status: "done" }])) }), null)
  })
})

describe("resumeState", () => {
  it("treats a resume as the judgement having been made", () => {
    const state = { steps: { ingest: { status: "needs-judgment", judgments: ["ads not cut"] } }, judgments: ["clip"] }
    const resumed = resumeState(state)

    assert.equal(resumed.steps.ingest.status, "done")
    assert.deepEqual((resumed.steps.ingest as StepState).resolved, ["ads not cut"])
    assert.deepEqual(resumed.judgments, [])
    assert.deepEqual(resumed.resolved, ["clip"])
  })

  it("re-runs a step that failed", () => {
    assert.equal(resumeState({ steps: { test: { status: "failed" } }, judgments: [] }).steps.test, undefined)
  })
})

describe("commitBlockers", () => {
  it("allows a commit when the tests passed and nothing waits on anyone", () => {
    assert.deepEqual(commitBlockers({ steps: { test: { status: "done" } }, judgments: [] }), [])
  })

  it("names every reason not to commit", () => {
    const blockers = commitBlockers({ steps: { test: { status: "failed" } }, judgments: ["listen to 12:01"] })

    assert.equal(blockers.length, 2)
  })
})

describe("mismatchJudgments", () => {
  const filler = n => Array.from({ length: n }, (_, i) => `word${i}`).join(" ")
  const said =
    "these five recipes are really important to show off this oven we think this oven will win them over like it is honestly a big year right you see what I mean"
  const looped = Array(5).fill("And I think we've got a new oven coming in.")
  const texts = ["we talked about hiring the very best people", ...looped, "then we planned the whole next season"]
  const source = (...parts) => parts.map((text, i) => ({ start: i * 60, text }))
  const heard = source("we talked about hiring the very best people", said, "then we planned the whole next season")

  it("holds the commit for a looped stretch, once per source that disagrees", () => {
    const judgments = mismatchJudgments(texts, [
      { label: "Apple", lines: heard },
      { label: "whisper's second pass", lines: heard },
    ])
    assert.equal(judgments.length, 2)
    assert.match(
      judgments[0],
      /^captions and Apple disagree over a stretch: lines 2–6 \(Apple 1:00\), \d+ words in the captions, \d+ in Apple: these five recipes/,
    )
    assert.match(judgments[1], /^captions and whisper's second pass disagree over a stretch/)
  })

  it("stays quiet when the captions agree, or there is no source", () => {
    const fixed = ["we talked about hiring the very best people", said, "then we planned the whole next season"]
    assert.deepEqual(mismatchJudgments(fixed, [{ label: "Apple", lines: heard }]), [])
    assert.deepEqual(mismatchJudgments(texts, []), [])
  })

  it("leaves short disagreements to the report", () => {
    const lines = ["we talked about hiring the very best people", "and the prices went up a lot", filler(20)]
    const theirs = source(
      "we talked about hiring the very best people",
      "and the crisis talks went on and on",
      filler(20),
    )
    assert.deepEqual(mismatchJudgments(lines, [{ label: "Apple", lines: theirs }]), [])
  })

  it("shortens a long stretch to thirty words", () => {
    const long = source(
      "we talked about hiring the very best people",
      `${said} ${filler(40)}`,
      "then we planned the whole next season",
    )
    const [judgment] = mismatchJudgments(texts, [{ label: "Apple", lines: long }])
    assert.equal(judgment.split(": ").at(-1).replace(/…$/, "").split(" ").length, 30)
  })
})

describe("one-sided stretches", () => {
  const intro = "we talked about hiring the very best people for the team"
  const outro = "then we planned the whole next season together with them"
  const missing = "it is not price tags or shelf space or any of that since shoppers can always just ask for more"
  const repeated = "and so I noticed it is about habits a certain kind of habit where somebody keeps trying"
  const source = (...parts) => parts.map((text, i) => ({ start: i * 60, text }))
  const both = lines => [
    { label: "Apple", lines },
    { label: "whisper's second pass", lines },
  ]

  it("holds the commit when both recognizers heard a stretch the captions lack", () => {
    const judgments = mismatchJudgments([intro, outro], both(source(intro, missing, outro)))
    assert.equal(judgments.length, 1)
    assert.match(
      judgments[0],
      /^captions miss a stretch: lines 1–2 \(whisper's second pass 1:00\), Apple heard \d+ words/,
    )
    assert.match(judgments[0], /: it is not price tags/)
  })

  it("holds the commit when neither recognizer heard a stretch the captions have", () => {
    const judgments = mismatchJudgments([intro, repeated, outro], both(source(intro, outro)))
    assert.equal(judgments.length, 1)
    assert.match(
      judgments[0],
      /^captions have an extra stretch: around lines 1–2, \d+ words neither Apple nor whisper's second pass heard: we talked/,
    )
  })

  it("names the line a duplicated stretch repeats", () => {
    const judgments = mismatchJudgments([intro, repeated, repeated, outro], both(source(intro, repeated, outro)))
    assert.equal(judgments.length, 1)
    assert.match(judgments[0], /\(line 3 repeats line 2\)/)
  })

  it("leaves a stretch only one recognizer disagrees on to the report, as Apple's own ad breaks are", () => {
    assert.deepEqual(
      mismatchJudgments(
        [intro, outro],
        [
          { label: "Apple", lines: source(intro, missing, outro) },
          { label: "whisper's second pass", lines: source(intro, outro) },
        ],
      ),
      [],
    )
    assert.deepEqual(mismatchJudgments([intro, outro], [{ label: "Apple", lines: source(intro, missing, outro) }]), [])
  })
})

describe("unheardTail", () => {
  const intro = "we talked about hiring the very best people for the team"
  const outro = "then we planned the whole next season together with them"
  const both = lines => [
    { label: "Apple", lines: lines.map((text, i) => ({ start: i * 60, text })) },
    { label: "whisper's second pass", lines: lines.map((text, i) => ({ start: i * 60, text })) },
  ]

  it("finds closing lines neither recognizer heard", () => {
    assert.deepEqual(unheardTail([intro, outro, "Bye.", "Bye."], both([intro, outro])), {
      from: 2,
      lines: ["Bye.", "Bye."],
    })
  })

  it("counts a line repeating the heard line before it as heard", () => {
    assert.equal(unheardTail([intro, outro, "Peace.", "Peace."], both([intro, `${outro} Peace. Peace.`])), null)
  })

  it("needs both recognizers, and something heard", () => {
    assert.equal(unheardTail([intro, outro, "Bye."], both([intro, outro]).slice(0, 1)), null)
    assert.equal(unheardTail([intro, outro], both([intro, outro])), null)
    assert.equal(unheardTail([intro, outro], both(["nothing in common at all here"])), null)
  })

  it("refuses to drop a filler-only line, a line repeated earlier, or a long run", () => {
    assert.match(unheardTail([intro, outro, "Um."], both([intro, outro]))!.problem!, /not deleted automatically/)
    assert.match(
      unheardTail([intro, "Bye.", outro, "Bye."], both([intro, outro]))!.problem!,
      /also appears on an earlier line/,
    )
    const many = Array.from({ length: 6 }, (_, i) => `closing line number ${i}`)
    assert.match(unheardTail([intro, outro, ...many], both([intro, outro]))!.problem!, /more than 5 lines/)
  })
})

describe("withoutTail", () => {
  it("drops the rows and every word-time entry keyed by them", () => {
    const rows = ["kept line", "Bye.", "Bye."].map(text => ({ startTime: "", endTime: "", text }))
    const wordsFile = {
      whisperModel: "m",
      words: { "kept line": [0, 100] },
      repeats: { "Bye.": [[0], null] },
      apple: { "Bye.": [0] },
    }
    const cut = withoutTail(rows, wordsFile, 1)
    assert.deepEqual(
      cut.rows.map(r => r.text),
      ["kept line"],
    )
    assert.deepEqual(cut.wordsFile, { whisperModel: "m", words: { "kept line": [0, 100] }, repeats: {}, apple: {} })
    assert.equal(withoutTail(rows, null, 1).wordsFile, null)
  })
})

describe("unsettled", () => {
  it("drops judgments already resumed past, so an unchanged stretch someone accepted does not block again", () => {
    assert.deepEqual(unsettled(["a", "b"], ["a"]), ["b"])
  })
})

describe("ingestSignals and DAI", () => {
  it("says there was DAI unless ingest found none", () => {
    assert.equal(ingestSignals("▸ slug=x\n▸ no DAI detected; nothing to trim\n").dai, false)
    assert.equal(ingestSignals("▸ slug=x\n▸ moving each ad seam onto the audio …\n").dai, true)
  })
})

describe("the sponsor cut in trim", () => {
  const sponsors = {
    segments: [
      { brand: "Brightdesk", category: "sponsor", cut: [451.35, 521.31] },
      { brand: "The Back Burner Letter", category: "self_promo", cut: null },
    ],
  }

  it("cuts the segments sponsors.ts decided on", () => {
    assert.deepEqual(
      sponsorsToCut({ data: {} }, sponsors).map(s => s.brand),
      ["Brightdesk"],
    )
  })

  it("does not cut again on a resume after the cut was made and the edge trim failed", () => {
    const resumed = resumeState({
      steps: {
        ingest: { status: "done" },
        apple: { status: "done" },
        sponsors: { status: "done" },
        trim: { status: "failed" },
      },
      judgments: [],
      data: { sponsorCut: true },
    })
    assert.equal(nextStep(resumed), "trim")
    assert.deepEqual(sponsorsToCut(resumed, sponsors), [])
  })

  it("has nothing to cut when the sponsors step found nothing or failed", () => {
    assert.deepEqual(sponsorsToCut({ data: {} }, null), [])
  })

  it("keeps the audio from before the cut beside index.mp3 once a sponsor read was cut", () => {
    assert.equal(keepsLocalBackup({ data: { sponsorCut: true } }), true)
    assert.equal(keepsLocalBackup({ data: {} }), false)
  })

  it("keeps the audio from before the cut once the night's ad check cut a DAI ad", () => {
    assert.equal(keepsLocalBackup({ data: { adVerdict: { verdict: "cut" } } }), true)
    assert.equal(keepsLocalBackup({ data: { adVerdict: { verdict: "none" } } }), false)
  })

  it("runs the sponsors step between apple and trim", () => {
    assert.deepEqual(STEPS.slice(STEPS.indexOf("apple"), STEPS.indexOf("trim") + 1), ["apple", "sponsors", "trim"])
  })
})

describe("sponsorFacts", () => {
  const segment = {
    brand: "Brightdesk",
    category: "sponsor",
    cut: [451.35, 521.31],
    delivered: [451.35, 521.31],
    beforeLine: 98,
    beforeText: "And then that brought us the spring menu we launched a few weeks ago.",
    afterLine: 109,
    afterText: "So let's talk about it.",
    reason: null,
  }
  const promo = {
    ...segment,
    brand: "Kitchen Notes",
    category: "self_promo",
    cut: null,
    delivered: null,
    reason: "the show's own promotion, not cut",
  }
  const sponsors = { segments: [segment, promo], tokens: { input: 1, cacheWrite: 0, cacheRead: 0, output: 1 } }

  it("gives the seam on the served audio, after the edge trim", () => {
    const facts = sponsorFacts({
      sponsors,
      cut: true,
      adCuts: [
        [0, 3.2],
        [451.35, 521.31],
      ],
    })
    assert.equal(facts.segments[0].cut, true)
    assert.equal(facts.segments[0].seam, 448.15)
    assert.equal(facts.segments[1].cut, false)
    assert.equal(facts.segments[1].reason, "the show's own promotion, not cut")
  })

  it("says the cut failed on every segment that was to be cut", () => {
    const facts = sponsorFacts({ sponsors, cut: false, cutError: "boom", adCuts: [] })
    assert.equal(facts.segments[0].cut, false)
    assert.equal(facts.segments[0].reason, "cutting failed: boom")
  })

  it("does not call a cut failed before trim has run", () => {
    assert.equal(sponsorFacts({ sponsors, adCuts: [] }).segments[0].reason, "the run did not reach the cut")
  })

  it("puts the seam at 0 when the read opened the episode, even merged with an ad before it", () => {
    const opening = { ...segment, beforeLine: null, beforeText: null, cut: [0, 60], delivered: [30, 90] }
    const facts = sponsorFacts({ sponsors: { segments: [opening] }, cut: true, adCuts: [[0, 90]] })
    assert.equal(facts.segments[0].seam, 0)
  })

  it("carries the step's failure", () => {
    assert.deepEqual(sponsorFacts({ sponsors: null, error: "claude did not answer three times", adCuts: [] }), {
      problem: "claude did not answer three times",
      segments: [],
      tokens: null,
    })
  })
})

describe("speech a late line start left uncaptioned", () => {
  const move = (deltaMs, apple) => ({ line: 267, deltaMs, from: "00:19:55.859", to: "00:20:03.360", apple, text: "" })
  const heard = text => text.split(" ").map((word, i) => ({ text: word, start: 1196 + i * 0.3, end: 1196.2 + i * 0.3 }))
  const HEARD = "And to see that persistence, and he also did it with just feedback to the kids"
  const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
  const before = [
    row(1190, 1203.36, "And then the next practice, same exact helping the kids get it."),
    row(1203.36, 1207, "Which is super hard to do for 11-year-old boys in sports, right?"),
  ]

  it("hears every line that started later, Apple agreeing with the new start or not", () => {
    const large = [move(7501, "none"), move(4200, "agrees"), move(-3500, "none"), move(3100, "disagrees")]
    assert.deepEqual(
      lateStarts(large).map(m => m.deltaMs),
      [7501, 4200, 3100],
    )
  })

  it("hears the stretch with speech on both sides of it", () => {
    assert.deepEqual(hearingWindow(1195.9, 1203.4), [1190.9, 1208.4])
    assert.deepEqual(hearingWindow(2, 6), [0, 11])
  })

  it("keeps a stretch only when whisper heard words inside it", () => {
    assert.equal(heardStretch(267, heard("um, uh"), 1195.9, 1203.4), null)
    assert.equal(heardStretch(267, heard(HEARD), 1195.9, 1203.4)!.heard, HEARD)
    assert.equal(heardStretch(267, heard(HEARD), 1180, 1195.9), null)
  })

  it("blocks the commit until the captions hold the heard words, however often it resumes", () => {
    const stretch = heardStretch(267, heard(HEARD), 1195.859, 1203.36)
    const [blocker] = uncaptionedSpeech(before, [stretch])
    assert.match(
      blocker,
      /^captions miss speech before line 267: whisper hears "And to see that persistence.*" at 19:55–20:03/,
    )
    const fixed = [before[0], row(1195.9, 1207, `${HEARD} about how they could get better, which is super hard.`)]
    assert.deepEqual(uncaptionedSpeech(fixed, [stretch]), [])
  })

  it("takes a word whisper spelled one letter off as the caption's word", () => {
    const captions = [
      row(3518.92, 3521.28, "Things will move much faster than..."),
      row(3521.28, 3523.46, "Holy moly."),
      row(3523.46, 3524.06, "Okay."),
      row(3524.06, 3526.42, "I can't even comprehend what that looks like."),
    ]
    const stretch = { line: 840, from: 3521.294, to: 3524.397, heard: "Oh, holy molly. I can't even" }
    assert.deepEqual(uncaptionedSpeech(captions, [stretch]), [])
  })

  it("never takes short words or a different first letter as the same word", () => {
    const captions = [row(100, 104, "So that they wanted there, and then some.")]
    const stretch = { line: 12, from: 100, to: 103, heard: "So what they wanted here" }
    assert.equal(uncaptionedSpeech(captions, [stretch]).length, 1)
  })

  it("has nothing to say about a run that heard no stretch", () => {
    assert.deepEqual(uncaptionedSpeech(before, undefined), [])
  })
})

describe("adoptAdVerdict", () => {
  const audio = { md5: "a".repeat(32), duration: 2187.128 }
  const verdict = { verdict: "none", writtenAt: "2026-12-19T01:00:00.000Z", audio, segments: [] }
  const stopped = {
    steps: { ingest: { status: "done" } },
    judgments: [],
    data: { adsNotCut: ["DAI detected but no master VTT is available as a reference; skipping the trim."] },
  }
  const of = (a: typeof audio) => () => a

  it("clears ads not cut on resume once ad-check.ts wrote a verdict for this audio", () => {
    const next = adoptAdVerdict(stopped, verdict, of(audio))
    assert.deepEqual(next.data.adsNotCut, [])
    assert.equal(next.data.adVerdict, verdict)
  })

  it("leaves the run as it was when there is no ad-check.json", () => {
    assert.equal(adoptAdVerdict(stopped, null, of(audio)), stopped)
  })

  it("refuses a verdict written for other audio, naming what differs", () => {
    assert.throws(
      () => adoptAdVerdict(stopped, verdict, of({ ...audio, md5: "b".repeat(32) })),
      /md5 a{32}; index\.mp3 is b{32}/,
    )
    assert.throws(() => adoptAdVerdict(stopped, verdict, of({ ...audio, duration: 2190 })), /2187\.128 s .* 2190 s/)
    assert.throws(() => adoptAdVerdict(stopped, { verdict: "none" }, of(audio)), /no audio md5/)
  })

  it("never compares an adopted verdict with index.mp3 again, once a later step trimmed it", () => {
    const adopted = adoptAdVerdict(stopped, verdict, of(audio))
    let measured = false
    const resumed = adoptAdVerdict(adopted, verdict, () => {
      measured = true
      return { md5: "c".repeat(32), duration: 2150.5 }
    })
    assert.equal(resumed, adopted)
    assert.equal(measured, false)
  })

  it("adopts a rewritten verdict again, checked against the audio as it is now", () => {
    const adopted = adoptAdVerdict(stopped, verdict, of(audio))
    const trimmed = { md5: "c".repeat(32), duration: 2150.5 }
    const rewritten = { ...verdict, verdict: "cut", writtenAt: "2026-12-19T02:00:00.000Z", audio: trimmed }
    assert.equal(adoptAdVerdict(adopted, rewritten, of(trimmed)).data.adVerdict, rewritten)
    assert.throws(() => adoptAdVerdict(adopted, rewritten, of(audio)), /md5/)
  })
})

describe("placeLeftAds", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    startTime: secondsToTimestamp(i * 4),
    endTime: secondsToTimestamp(i * 4 + 4),
    text: `This is sentence number ${i} of the episode.`,
  }))
  const at = 41
  const start = timestampToSeconds(rows[at].startTime)
  const end = timestampToSeconds(rows[at + 1].endTime)
  const left = (s: number, e: number) => ({
    verdict: "left",
    segments: [{ lines: [45, 46], start: s, end: e, texts: [rows[at].text, rows[at + 1].text], reason: "x" }],
  })
  const sponsor = (from: number, to: number) => ({
    brand: "Acme",
    cut: true,
    delivered: [from, to] as [number, number],
  })

  it("finds an ad left in the audio again after later steps moved the lines, by its time", () => {
    const [segment] = placeLeftAds(left(start + 30, end + 30), rows, [[0, 30]], []).segments
    assert.deepEqual(segment.lines, [at + 1, at + 2])
    assert.equal(segment.start, start)
    assert.deepEqual(segment.texts, [rows[at].text, rows[at + 1].text])
    assert.equal(segment.laterCut, undefined)
  })

  it("leaves out the episode lines either side when retime moved the ad's edges off its old times", () => {
    const [segment] = placeLeftAds(left(start - 0.3, end + 0.6), rows, [], []).segments
    assert.deepEqual(segment.lines, [at + 1, at + 2])
    assert.deepEqual(segment.texts, [rows[at].text, rows[at + 1].text])
  })

  it("calls an ad cut later when only a sliver of it is left", () => {
    const [segment] = placeLeftAds(left(start, end), rows, [[start, end - 0.4]], []).segments
    assert.equal(segment.lines, null)
    assert.deepEqual(segment.laterCut, { spans: [[start, end - 0.4]], brands: [] })
  })

  it("says the sponsors step cut an ad the check left, instead of placing it", () => {
    const v = placeLeftAds(left(start, end), rows, [[start - 0.2, end + 0.3]], [sponsor(start - 0.2, end + 0.3)])
    const [segment] = v.segments
    assert.equal(segment.lines, null)
    assert.deepEqual(segment.laterCut, { spans: [[start - 0.2, end + 0.3]], brands: ["Acme"] })
    assert.deepEqual(segment.texts, [rows[at].text, rows[at + 1].text])
  })

  it("places what is left of an ad the sponsors step cut only part of, and names the part cut", () => {
    const mid = timestampToSeconds(rows[at].endTime)
    const [segment] = placeLeftAds(
      left(start, end),
      rows.toSpliced(at + 1, 1),
      [[mid, end]],
      [sponsor(mid, end)],
    ).segments
    assert.deepEqual(segment.lines, [at + 1, at + 1])
    assert.equal(segment.start, start)
    assert.equal(segment.end, mid)
    assert.deepEqual(segment.texts, [rows[at].text])
    assert.deepEqual(segment.laterCut, { spans: [[mid, end]], brands: ["Acme"] })
  })
})

describe("selectedRecord", () => {
  const url = "https://podcasts.apple.com/us/podcast/x/id1?i=2"

  it("writes the url and the real time before the download, with no title or show yet", () => {
    assert.deepEqual(selectedRecord(null, { url, now: "2026-12-20T13:05:00.123Z" }), {
      url,
      selectedAt: "2026-12-20T13:05:00Z",
    })
  })

  it("adds title and show after the download and keeps the first selectedAt", () => {
    const first = selectedRecord(null, { url, now: "2026-12-20T13:05:00Z" })
    assert.deepEqual(selectedRecord(first, { url, title: "T", show: "S", now: "2026-12-20T13:30:00Z" }), {
      url,
      title: "T",
      show: "S",
      selectedAt: "2026-12-20T13:05:00Z",
    })
  })

  it("starts over when the earlier record is for another episode", () => {
    const other = { url: "https://podcasts.apple.com/us/podcast/y/id1?i=3", selectedAt: "2026-12-20T12:00:00Z" }
    assert.equal(selectedRecord(other, { url, now: "2026-12-20T13:05:00Z" }).selectedAt, "2026-12-20T13:05:00Z")
  })
})

describe("readContext", () => {
  const rows = ["one", "two", "three", "four", "five", "six", "seven"].map((text, i) => ({
    startTime: `00:00:${String(i * 10).padStart(2, "0")}.000`,
    endTime: `00:00:${String(i * 10 + 9).padStart(2, "0")}.000`,
    text,
  }))
  const translations = { one: "一", two: "二", three: "三", four: "四", five: "五", six: "六" }

  it("gives each read line with two lines either side, their times, text and translation", () => {
    const md =
      readContext(rows, translations, [{ index: 3, start: 30, text: "four", reasons: ["translation-duplicate"] }]) ?? ""
    assert.match(md, /## Line 4 · 0:30 · translation-duplicate/)
    for (const n of [2, 3, 5, 6]) assert.match(md, new RegExp(`^- ${n} · `, "m"))
    assert.match(md, /^- \*\*4 · 0:30 · four\*\*\n {2}四$/m)
    assert.doesNotMatch(md, /^- 1 · /m)
    assert.doesNotMatch(md, /^- 7 · /m)
  })

  it("stops at the file's edges and says when a line has no translation", () => {
    const md =
      readContext(rows, translations, [
        { index: 0, start: 0, text: "one", reasons: ["fragment"] },
        { index: 6, start: 60, text: "seven", reasons: ["ad-seam", "shortest"] },
      ]) ?? ""
    assert.match(md, /## Line 1 · 0:00 · fragment/)
    assert.match(md, /## Line 7 · 1:00 · ad-seam, shortest/)
    assert.match(md, /^- \*\*7 · 1:00 · seven\*\*\n {2}\(no translation\)$/m)
  })

  it("finds a line by its text when lines before it were added or removed since it was picked", () => {
    const md =
      readContext(rows.slice(1), translations, [{ index: 3, start: 30, text: "four", reasons: ["fragment"] }]) ?? ""
    assert.match(md, /## Line 3 · 0:30 · fragment/)
    assert.match(md, /^- \*\*3 · 0:30 · four\*\*$/m)
  })

  it("takes the nearest of several lines with the same text", () => {
    const repeated = ["Yeah.", "a", "b", "c", "Yeah.", "d", "e"].map((text, i) => ({
      startTime: `00:00:${String(i * 10).padStart(2, "0")}.000`,
      endTime: `00:00:${String(i * 10 + 9).padStart(2, "0")}.000`,
      text,
    }))
    const withoutB = repeated.filter(r => r.text !== "b")
    const md = readContext(withoutB, {}, [{ index: 4, start: 40, text: "Yeah.", reasons: ["shortest"] }]) ?? ""
    assert.match(md, /## Line 4 · 0:40 · shortest/)
  })

  it("does not take a line with the same text elsewhere for one that was merged away", () => {
    const repeated = ["a", "Yeah.", "b", "Yeah."].map((text, i) => ({
      startTime: `00:00:${String(i * 10).padStart(2, "0")}.000`,
      endTime: `00:00:${String(i * 10 + 9).padStart(2, "0")}.000`,
      text,
    }))
    const merged = repeated.filter((_, i) => i !== 1)
    const md = readContext(merged, {}, [{ index: 1, start: 10, text: "Yeah.", reasons: ["fragment"] }]) ?? ""
    assert.match(md, /## What was line 2 is no longer in the captions · fragment/)
  })

  it("says a picked line is gone, rather than failing, when the captions no longer have it", () => {
    const md =
      readContext(rows.slice(0, 5), translations, [{ index: 6, start: 60, text: "seven", reasons: ["shortest"] }]) ?? ""
    assert.match(md, /## What was line 7 is no longer in the captions · shortest\n\n“seven”/)
  })

  it("returns null when nothing is to be read", () => {
    assert.equal(readContext(rows, translations, []), null)
  })
  it("puts under each read line what Apple and the second whisper pass heard over it", () => {
    const apple = [
      { start: 29.2, end: 29.9, text: "before" },
      { start: 29.8, end: 30.4, text: "This" },
      { start: 31, end: 32, text: "was" },
      { start: 38.4, end: 39.2, text: "28." },
      { start: 38.9, end: 39.6, text: "after" },
    ]
    const md =
      readContext(
        rows,
        translations,
        [{ index: 3, start: 30, text: "four", reasons: ["translation-length"] }],
        [
          { label: "Apple", words: apple, none: "no Apple transcript" },
          { label: "whisper's second pass", words: [{ start: 50, end: 51, text: "six" }], none: "no such transcript" },
        ],
      ) ?? ""
    assert.match(md, /^Apple \(0:30–0:39\): “This was 28\.”$/m)
    assert.match(md, /^whisper's second pass \(0:30–0:39\): no words here$/m)
    assert.doesNotMatch(md, /before|after/)
  })

  it("says which transcript is missing instead of leaving it out", () => {
    const md =
      readContext(
        rows,
        translations,
        [{ index: 3, start: 30, text: "four", reasons: ["fragment"] }],
        [
          { label: "Apple", words: null, none: "not the same delivery" },
          { label: "whisper's second pass", words: null, none: "no such transcript" },
        ],
      ) ?? ""
    assert.match(md, /^Apple: not the same delivery$/m)
    assert.match(md, /^whisper's second pass: no such transcript$/m)
  })
})

describe("claudeMissingStep", () => {
  it("fails the step when the script could not find claude, so the run stops and a resume reruns it", () => {
    const step = claudeMissingStep(3)
    assert.equal(step?.status, "failed")
    assert.match(step?.notes[0] ?? "", /claude not found/)
  })

  it("leaves every other exit to the step's own handling", () => {
    assert.equal(claudeMissingStep(0), null)
    assert.equal(claudeMissingStep(1), null)
  })
})

describe("missedContext", () => {
  const row = (start, end, text) => ({ startTime: secondsToTimestamp(start), endTime: secondsToTimestamp(end), text })
  const rows = [
    row(3500, 3515, "Long before the stretch."),
    row(3516, 3521, "Things will move much faster than..."),
    row(3521, 3522, "Holy moly."),
    row(3522, 3523, "Okay."),
    row(3523, 3526, "I can't even comprehend what that looks like."),
    row(3540, 3545, "Long after the stretch."),
  ]
  const translations = { "Holy moly.": "天哪。", "Okay.": "好。" }
  const stretch = { line: 3, from: 3521.3, to: 3524.4, heard: "Oh, holy molly. Okay." }
  const served = [
    { start: 3519, end: 3519.4, text: "faster" },
    { start: 3521.3, end: 3521.4, text: "Holy" },
    { start: 3521.3, end: 3521.4, text: "moly." },
    { start: 3528, end: 3528.2, text: "later" },
    { start: 3600, end: 3600.2, text: "far" },
  ]

  it("gives each stretch with what whisper heard, Apple's words and the captions around it", () => {
    const md = missedContext(rows, translations, served, [stretch]) ?? ""
    assert.match(md, /^# Speech the captions may miss, blocking the commit \(1\)$/m)
    assert.match(md, /^## Before line 3 · 58:41–58:44$/m)
    assert.match(md, /^whisper on re-hearing this stretch: “Oh, holy molly\. Okay\.”$/m)
    assert.match(md, /^Apple \(58:36–58:49\): “faster Holy moly\. later”$/m)
    assert.match(md, /^- 3 · 58:41 · Holy moly\.\n {2}天哪。$/m)
    assert.match(md, /^- 5 · 58:43 · I can't even comprehend what that looks like\.\n {2}\(no translation\)$/m)
    assert.doesNotMatch(md, /Long before|Long after|far/)
  })

  it("says so when there is no Apple transcript, or Apple has no words there", () => {
    assert.match(missedContext(rows, {}, null, [stretch]) ?? "", /^Apple: no Apple transcript$/m)
    assert.match(missedContext(rows, {}, [], [stretch]) ?? "", /^Apple \(58:36–58:49\): no words here$/m)
  })

  it("returns null when nothing blocked the commit", () => {
    assert.equal(missedContext(rows, translations, served, []), null)
  })
})
