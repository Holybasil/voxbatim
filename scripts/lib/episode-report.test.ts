import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { heardCell, renderCaptionsReport, renderNightReport } from "./episode-report.ts"

const item = (span, replacement, youtube, apple, reason = "why") => ({
  span,
  replacement,
  verdict: "auto",
  reason,
  sources: { youtube, apple },
})

const episode = {
  slug: "mourning-the-death-of-code",
  name: "1051: Mourning the Death of Code",
  youtube: { url: "https://youtu.be/MrIzFnU0unk" },
  apple: { sentences: 762 },
  stats: {
    lines: 835,
    uncheckedLines: 0,
    auto: 1,
    ask: 1,
    manual: 0,
    dropped: 7,
    sources: { youtube: { coveredLines: 798 }, apple: { coveredLines: 791 } },
  },
  lines: [
    {
      line: 25,
      time: "01:25",
      verdict: "auto",
      text: "We use Cloud Code.",
      to: "We use Claude Code.",
      items: [
        item(
          "Cloud Code",
          "Claude Code",
          { support: "agree", heard: ["Claude", "Code"] },
          { support: "agree", heard: ["Claude", "Code"] },
        ),
      ],
    },
    {
      line: 743,
      time: "53:02",
      verdict: "ask",
      text: "a newer LED",
      to: "a Neewer LED",
      items: [
        {
          ...item(
            "newer",
            "Neewer",
            { support: "silent", heard: [] },
            { support: "none", heard: [] },
            "Neewer makes photo lights",
          ),
          verdict: "ask",
        },
      ],
    },
  ],
  unreviewed: [{ line: 50, span: "that", youtube: "", apple: "", kept: "it reads well", proposed: null }],
  onlyApple: [{ after: 18, heard: "percent", appleTime: "01:06" }],
  untranscribed: [{ start: 3459.4, end: 3462, verdict: "mistimed", heard: "or white" }],
  tokens: { input: 1, cacheWrite: 2, cacheRead: 3, output: 4 },
}

describe("heardCell", () => {
  it("says the recognizer matched the caption when it was silent there", () => {
    assert.equal(heardCell({ support: "silent", heard: [] }), "same as the caption")
  })

  it("says the recognizer did not cover the line", () => {
    assert.equal(heardCell({ support: "none", heard: [] }), "not covered")
    assert.equal(heardCell(undefined), "not covered")
  })

  it("quotes what it heard otherwise", () => {
    assert.equal(heardCell({ support: "agree", heard: ["Claude", "Code"] }), "Claude Code")
  })
})

describe("renderCaptionsReport", () => {
  const retext = { applied: 2, orphan: 0, refused: 0, unchecked: 0, translationsDropped: 0, wordTimesDropped: 1 }
  const report = renderCaptionsReport({ episode, retext, date: "2026-11-04", fill: true })

  it("puts each auto correction in the auto table with the sources that agreed", () => {
    assert.match(report, /\| 25 \| 01:25 \| Cloud Code → Claude Code \| YouTube, Apple \|/)
  })

  it("puts each ask correction in its own table with what each recognizer heard", () => {
    assert.match(
      report,
      /\| 743 \| 53:02 \| newer → Neewer \| same as the caption \| not covered \| Neewer makes photo lights \|/,
    )
  })

  it("says how to undo a correction", () => {
    assert.match(report, /retext\.ts mourning-the-death-of-code --line <line> --from "<after>" --to "<before>"/)
  })

  it("never claims the captions are now correct", () => {
    assert.doesNotMatch(report, /captions (are|is) (now |all )*(right|correct|fine)/i)
  })

  it("lists what was recorded but not changed", () => {
    assert.match(report, /\| 50 \| that \|/)
    assert.match(report, /percent/)
    assert.match(report, /mistimed/)
  })

  it("says the dropped-words check did not run for a run that predates it", () => {
    assert.match(report, /## Added: voiced, missing from the captions, heard by Apple\n\nNot checked\./)
  })

  describe("with words inserted where the audio was voiced and Apple heard them", () => {
    const dropped = {
      problem: null,
      applied: 1,
      wordTimesDropped: 1,
      found: [{ line: 18, start: "00:01:06.120", heard: "percent", spare: 0.8, voiced: 1 }],
    }
    const withDropped = renderCaptionsReport({ episode, retext, date: "2026-11-04", fill: true, dropped })

    it("lists each one with its line, time and the words added", () => {
      assert.match(withDropped, /\| 18 \| 01:06 \| percent \| 0\.8s \/ 100% \|/)
    })

    it("takes it out of the record-only list, because it is no longer missing", () => {
      assert.doesNotMatch(withDropped, /After line 18 \(Apple 01:06\): percent/)
    })
  })

  it("takes a run put at the start of the next line out of the record-only list too", () => {
    const opened = {
      problem: null,
      applied: 1,
      wordTimesDropped: 1,
      found: [{ line: 19, after: 18, start: "00:01:06.120", heard: "percent", spare: 0.8, voiced: 1 }],
    }
    const report = renderCaptionsReport({ episode, retext, date: "2026-11-04", fill: true, dropped: opened })
    assert.match(report, /\| 19 \| 01:06 \| percent \|/)
    assert.doesNotMatch(report, /After line 18 \(Apple 01:06\): percent/)
  })

  it("says why nothing was inserted when Apple heard a different delivery", () => {
    const dropped = {
      problem: "not the same delivery, so nothing was added",
      applied: 0,
      wordTimesDropped: 0,
      found: [],
    }
    assert.match(
      renderCaptionsReport({ episode, retext, date: "2026-11-04", fill: true, dropped }),
      /Nothing added: not the same delivery, so nothing was added/,
    )
  })
})

describe("renderNightReport", () => {
  const facts = {
    date: "2026-11-04",
    show: "Syntax",
    core: true,
    title: "1051: Mourning the Death of Code",
    released: "2026-10-28",
    url: "https://podcasts.apple.com/us/podcast/x?i=1",
    slug: "mourning-the-death-of-code",
    durationSeconds: 3475,
    lines: 835,
    seams: [],
    dai: false,
    adsNotCut: [],
    trim: { head: 0, tail: 11.6, trimmed: true, heldBack: [] },
    retime: { moved: 570, medianMs: 120, largestMs: 5250, large: [] },
    words: { timed: 760, apple: 3, total: 835 },
    tests: "pnpm test passed",
    captions: { applied: 36, auto: 21, ask: 15, report: "routine/new-episode/2026-11-04-2126/captions.md" },
    commit: "5d00b33",
    commitBlockers: [],
    tokens: ["translation: …"],
  }
  const report = renderNightReport(facts)

  it("lists each sponsor read: what was cut, where the seam is, and the sentences either side", () => {
    const sponsors = {
      problem: null,
      tokens: null,
      segments: [
        {
          brand: "WorkOS",
          category: "sponsor",
          cut: true,
          reason: null,
          delivered: [451.35, 521.31],
          seam: 448.15,
          beforeText: "A few weeks ago.",
          afterText: "So let's talk about it.",
          beforeLine: 98,
          afterLine: 109,
        },
        {
          brand: "Every",
          category: "self_promo",
          cut: false,
          reason: "the show's own promotion, not cut",
          delivered: null,
          seam: null,
          beforeText: "Back then.",
          afterText: null,
          beforeLine: 500,
          afterLine: null,
        },
      ],
    }
    const withSponsors = renderNightReport({ ...facts, sponsors })
    assert.match(
      withSponsors,
      /- \*\*Sponsor reads\*\*:\n {2}- WorkOS \(paid sponsor\): cut, 7:31\.4–8:41\.3 of the original audio \(70\.0s\), seam now at 7:28\.1; before it “A few weeks ago\.”, after it “So let's talk about it\.”\n {2}- Every \(own promotion\): kept, the show's own promotion, not cut; after line 500 to the end\n/,
    )
  })

  it("says when no sponsor read was found, and why the reads were not looked for", () => {
    assert.match(
      renderNightReport({ ...facts, sponsors: { problem: null, segments: [] } }),
      /- \*\*Sponsor reads\*\*: none found\n/,
    )
    assert.match(
      renderNightReport({ ...facts, sponsors: { problem: "claude did not answer", segments: [] } }),
      /- \*\*Sponsor reads\*\*: not looked for, all still in: claude did not answer\n/,
    )
  })

  it("counts the words inserted where whisper dropped them, and says nothing when there were none", () => {
    const withDropped = renderNightReport({ ...facts, captions: { ...facts.captions, dropped: 2 } })
    assert.match(withDropped, /also added words in 2 places whisper dropped and Apple heard/)
    assert.doesNotMatch(report, /whisper dropped and Apple heard/)
  })

  it("splits the lines with word times by where the times came from, and counts the ones without", () => {
    assert.match(
      report,
      /- \*\*Word times\*\*: 760 of 835 lines\n {2}- whisper: 757\n {2}- Apple: 3\n {2}- none \(the whole line lights at once\): 75\n/,
    )
  })

  it("says why Apple timed nothing when it was not used", () => {
    const skipped = renderNightReport({
      ...facts,
      words: { timed: 760, apple: 0, appleProblem: "not the same delivery", total: 835 },
    })
    assert.match(skipped, /\n {2}- Apple: 0 \(not used: not the same delivery\)\n/)
  })

  it("says how many of Apple's lines were reopened at their start, and how many only partly", () => {
    const words = { timed: 760, apple: 9, appleReopened: 6, applePartial: 2, total: 835 }
    assert.match(renderNightReport({ ...facts, words }), /\n {2}- Apple: 9: 6 opened earlier \(2 only partly\)\n/)
    assert.match(
      renderNightReport({ ...facts, words: { ...words, applePartial: 0 } }),
      /\n {2}- Apple: 9: 6 opened earlier\n/,
    )
    assert.match(report, /\n {2}- Apple: 3\n/)
  })

  it("says how many of Apple's lines were split apart at their end", () => {
    const words = { timed: 760, apple: 9, appleReopened: 6, applePartial: 2, appleClosed: 3, total: 835 }
    assert.match(
      renderNightReport({ ...facts, words }),
      /\n {2}- Apple: 9: 6 opened earlier \(2 only partly\), 3 had their last words spread\n/,
    )
    assert.match(
      renderNightReport({ ...facts, words: { ...words, appleReopened: 0, applePartial: 0 } }),
      /\n {2}- Apple: 9: 3 had their last words spread\n/,
    )
  })

  it("says how many lines had their middle words split apart, apart from the lines Apple timed", () => {
    const words = {
      timed: 760,
      apple: 9,
      appleReopened: 6,
      applePartial: 0,
      appleClosed: 3,
      appleSplit: 41,
      total: 835,
    }
    assert.match(
      renderNightReport({ ...facts, words }),
      /\n {2}- Apple: 9: 6 opened earlier, 3 had their last words spread; 41 more had middle words spread\n/,
    )
    assert.match(
      renderNightReport({ ...facts, words: { ...words, apple: 0, appleReopened: 0, appleClosed: 0 } }),
      /\n {2}- Apple: 0; 41 more had middle words spread\n/,
    )
  })

  it("gives no reason when Apple was used and simply had nothing to add", () => {
    const none = renderNightReport({ ...facts, words: { timed: 760, apple: 0, appleProblem: null, total: 835 } })
    assert.match(none, /\n {2}- Apple: 0\n/)
  })

  it("leaves a marked slot for each part only Claude can write", () => {
    for (const slot of ["<!-- Claude: status,", "<!-- Claude: reading,", "<!-- Claude: live, what publish-night.ts"])
      assert.ok(report.includes(slot), slot)
    assert.equal(report.match(/<!-- Claude: [^>]+-->/g)!.length, 3)
    assert.doesNotMatch(report, /shadowing/i)
  })

  it("ends with how to pick the night up again, from the pointer every night folder is reached through", () => {
    const last = report.slice(report.lastIndexOf("\n## "))
    assert.match(last, /^\n## To continue\n/)
    assert.match(last, /routine\/latest\.md/)
    assert.match(last, /report\.md/)
    assert.doesNotMatch(report, /routine\/reports/)
  })

  it("states the trim and the commit as facts", () => {
    assert.match(report, /11\.6s at the end/)
    assert.match(report, /5d00b33/)
  })

  it("records what was checked from the night's own facts, without asking the user to confirm or listen to any of it", () => {
    const checked = text => {
      const start = text.indexOf("## Checks")
      return text.slice(start, text.indexOf("\n## ", start))
    }
    assert.match(checked(report), /11\.6s at the end/)
    assert.match(checked(report), /760 of 835 lines/)
    const tail = renderNightReport({ ...facts, unheardTail: { from: 830, lines: ["Thanks for listening."] } })
    assert.match(checked(tail), /Extra closing lines/)
    assert.doesNotMatch(tail, /Waiting for you|needs a listen/)
  })

  it("says the ads are still in when they were detected and not cut, rather than that there were none", () => {
    const left = renderNightReport({ ...facts, adsNotCut: ["No ad ranges detected; skipping the trim"] })

    assert.match(
      left,
      /\*\*Ads\*\*: not cut, still in the audio and the captions \(No ad ranges detected; skipping the trim\)/,
    )
    assert.doesNotMatch(left, /no dynamically inserted ads/)
  })

  describe("the ad check's verdict", () => {
    const none = {
      verdict: "none",
      declared: 2337,
      delivered: 2187.13,
      phrases: 1,
      urls: 0,
      notAd: [
        { line: 535, text: "My coffee brand is brought to you by me.", phrases: ["brought to you by"], urls: [] },
      ],
      edges: { head: 0, tail: 0.37 },
      apple: { ads: 5, adjacent: 5, inOurs: 0, ok: [] },
      segments: [],
    }

    it("says there were no ads and why, never that they were left in", () => {
      const out = renderNightReport({ ...facts, dai: true, adsNotCut: [], adVerdict: none })
      const line = out.split("\n").find(l => l.startsWith("- **Ads**"))!
      assert.match(line, /no ads, judged from our own captions/)
      assert.match(line, /150s shorter than the show declares/)
      assert.match(line, /ad phrases in 1 line, none of them an ad: line 535 .*web addresses in 0 lines/)
      assert.match(line, /0s before the first line, 0\.37s after the last/)
      assert.match(line, /each of the 5 ads in Apple's copy falls between two lines that are consecutive in ours/)
      assert.doesNotMatch(out, /not cut|listened for/)
    })

    it("names each Apple ad it judged absent from our copy", () => {
      const ok = {
        n: 2,
        start: 1500,
        end: 1530,
        hits: ["brought to you by"],
        sentences: ["This show is brought to you by Acme."],
        inOurs: null,
        before: { line: 400, text: "So that was it." },
        after: { line: 398, text: "And then we left." },
        adjacent: false,
      }
      const out = renderNightReport({
        ...facts,
        dai: true,
        adVerdict: { ...none, apple: { ads: 5, adjacent: 4, inOurs: 0, ok: [ok] } },
      })
      assert.match(
        out,
        /4 of the 5 ads.*Apple's brought to you by at 25:00\.0 is not adjacent between our lines 400 and 398, judged absent from ours after reading the lines around it/,
      )
    })

    it("says it was not compared with Apple when there was no Apple transcript", () => {
      const out = renderNightReport({ ...facts, dai: true, adVerdict: { ...none, apple: null } })
      assert.match(out, /no ads, judged from our own captions.*no Apple transcript, not compared with Apple/)
    })

    it("lists each segment it cut with its time and text", () => {
      const cut = {
        verdict: "cut",
        delivered: 2337,
        segments: [
          {
            lines: [17, 19],
            start: 61.1,
            end: 99,
            cut: [61.04, 99.2],
            texts: ["This episode is presented by Acme.", "Visit acme.com to learn more.", "Now back to the episode."],
          },
        ],
      }
      const out = renderNightReport({ ...facts, dai: true, adVerdict: cut })
      assert.match(
        out,
        /\*\*Ads\*\*: cut 1 segment: lines 17–19, 1:01\.0–1:39\.2 of the original audio \(38\.2s\): “This episode is presented by Acme\. Visit acme\.com to learn more\. Now back to the episode\.”/,
      )
      assert.doesNotMatch(out, /not cut|listened for/)
    })

    it("says where an ad left in the audio is and why, never asking anyone to listen", () => {
      const left = {
        verdict: "left",
        delivered: 2337,
        segments: [
          {
            lines: [17, 19],
            start: 61.1,
            end: 99,
            cut: null,
            texts: ["This episode is presented by Acme.", "Now back to the episode so tell me."],
            reason: "no safe cut: line 19 also holds episode words (marked with --mixed)",
          },
        ],
      }
      const out = renderNightReport({ ...facts, dai: true, adVerdict: left })
      assert.match(
        out,
        /\*\*Ads\*\*: 1 ad not cut, left in the audio: lines 17–19 \(1:01\.1–1:39\.0\), no safe cut: line 19 also holds episode words \(marked with --mixed\): “This episode is presented by Acme\./,
      )
      assert.doesNotMatch(out, /listened for/)
    })

    it("says an ad the check left in was cut later by the sponsors step, not that it is still there", () => {
      const left = {
        verdict: "left",
        delivered: 2337,
        segments: [
          {
            lines: null,
            start: 61.1,
            end: 99,
            cut: null,
            texts: ["This episode is presented by Acme."],
            reason: "did not clear the bar, and leaving it in was chosen",
            laterCut: { spans: [[60.9, 99.3]], brands: ["Acme"] },
          },
          {
            lines: [300, 301],
            start: 1500,
            end: 1530,
            cut: null,
            texts: ["Visit rocket.com."],
            reason: "no safe cut",
            laterCut: { spans: [[1525, 1530]], brands: [] },
          },
        ],
      }
      const out = renderNightReport({ ...facts, dai: true, adVerdict: left })
      assert.match(
        out,
        /\*\*Ads\*\*: 1 ad not cut, left in the audio: lines 300–301 \(25:00\.0–25:30\.0\), no safe cut: “Visit rocket\.com\.” \(25:25\.0–25:30\.0 of the original audio in it was cut later\)\. 1 ad the check left in and a later step cut: 1:00\.9–1:39\.3 of the original audio \(the sponsor cut, Acme\): “This episode is presented by Acme\.”/,
      )
    })
  })

  it("names the seams that stayed on whisper's cue boundary once the ads are cut", () => {
    const seam = "Seam at 1210.92s (ad starts) not aligned: no silence between «it?» and «Hi,»"
    const cut = renderNightReport({ ...facts, dai: true, unalignedSeams: [seam] })

    assert.ok(
      cut.includes(
        `cut, and every seam continues the publisher's transcript. These seams could not be placed on the sound and sit on whisper's segment boundaries: ${seam}`,
      ),
    )
    assert.doesNotMatch(renderNightReport({ ...facts, dai: true }), /could not be placed on the sound/)
  })

  it("states how far the lines moved, and that none moved past three seconds", () => {
    assert.match(report, /\*\*retime\*\*: 570 lines moved, median 120ms, largest 5\.25s; none moved more than 3s/)
  })

  it("lists each move past three seconds with whether Apple agrees, as written rather than refused", () => {
    const large = [
      { line: 75, deltaMs: 5140, from: "00:05:36.100", to: "00:05:41.240", apple: "agrees", text: "And so" },
      { line: 90, deltaMs: -3200, from: "00:06:33.200", to: "00:06:30.000", apple: "disagrees", text: "Then" },
      { line: 21, deltaMs: 4000, from: "00:01:01.320", to: "00:01:05.320", apple: "none", text: "First" },
    ]
    const moved = renderNightReport({ ...facts, retime: { ...facts.retime, large } })

    assert.match(moved, /3 moved more than 3s and were written all the same/)
    assert.match(moved, /line 75 \+5\.14s \(5:36\.1 → 5:41\.2\), Apple agrees/)
    assert.match(moved, /line 90 -3\.20s \(6:33\.2 → 6:30\.0\), Apple disagrees/)
    assert.match(moved, /line 21 \+4\.00s \(1:01\.3 → 1:05\.3\), no Apple transcript/)
  })

  it("says retime did not run when there were no word times", () => {
    assert.match(renderNightReport({ ...facts, retime: null }), /\*\*retime\*\*: did not run \(no word times\)/)
  })

  it("compares every line it can place against Apple's start for it, and lists each one the filter kept", () => {
    const off = [
      { line: 71, startTime: "00:05:33.160", deltaMs: 7740, text: "I love this." },
      { line: 166, startTime: "00:12:37.100", deltaMs: -3320, text: "I kind of like this idea." },
    ]
    const checked = renderNightReport({
      ...facts,
      apple: { lines: 445, located: 337, medianMs: 200, sameDelivery: true, off },
    })

    assert.match(checked, /\*\*Against Apple\*\*: 337 of 445 lines placed in Apple's transcript/)
    assert.match(
      checked,
      /starts a median 200ms apart; 2 at least 3s apart where Apple's own times run on evenly and the match is this very line: /,
    )
    assert.match(checked, /line 71 is 7\.74s early \(5:33\.2\) “I love this\.”/)
    assert.match(checked, /line 166 is 3\.32s late \(12:37\.1\) “I kind of like this idea\.”/)
  })

  it("says so when no line is 3 s or more off Apple", () => {
    const checked = renderNightReport({
      ...facts,
      apple: { lines: 445, located: 337, medianMs: 200, sameDelivery: true, off: [] },
    })

    assert.match(
      checked,
      /starts a median 200ms apart; none at least 3s apart \(not counting lines where Apple's own times break or the match is another line\)/,
    )
  })

  it("refuses to compare against an Apple transcript of another version of the audio, listing no line", () => {
    const off = [{ line: 94, startTime: "00:05:09.000", deltaMs: 22209, text: "Practice makes perfect." }]
    const elsewhere = renderNightReport({
      ...facts,
      apple: { lines: 542, located: 18, medianMs: 272, sameDelivery: false, off },
    })

    assert.match(
      elsewhere,
      /\*\*Against Apple\*\*: Apple's transcript is of another version of the audio \(only 18 of 542 lines match, 3%, starts a median 0\.27s apart\), so nothing was compared/,
    )
    assert.doesNotMatch(elsewhere, /line 94/)
  })

  it("says nothing was compared without an Apple transcript", () => {
    assert.match(
      renderNightReport({ ...facts, apple: null }),
      /\*\*Against Apple\*\*: no Apple transcript, not compared/,
    )
  })

  it("says nothing about decoding when whisper never ran away", () => {
    assert.doesNotMatch(report, /\*\*Decoding\*\*/)
  })

  describe("after a runaway decode", () => {
    const first = { onset: 77.68, prefix: "Matt Abrahams: ", offset: 75.68 }
    const rescued = {
      failed: false,
      restarts: [first],
      app: {
        inCut: "head",
        line: 1,
        startTime: "00:00:00.000",
        text: "The ability to handle yourself in interviews and other high-pressure situations can make the difference.",
      },
      lengths: [17, 16, 18],
    }

    it("says where it restarted, right after the ads, and where that is in the app when it fell in the cut head", () => {
      const out = renderNightReport({ ...facts, decode: rescued })
      assert.match(
        out,
        /- \*\*Ads\*\*: .*\n- \*\*Decoding\*\*: whisper ran away from 1:17\.7 of the original audio \(every line gains “Matt Abrahams: ”\); restarted there, and the joined result is clean\. The onset is in the cut opening; the first app line after it is line 1 \(00:00\) “The ability to handle yourself in interviews and other high-pressure situations can…”\. Average sentence length per 10 minutes: 17 \/ 16 \/ 18 words\n/,
      )
    })

    it("names the app line playing at the onset when it was not cut", () => {
      const app = { inCut: null, line: 212, startTime: "00:14:02.120", text: "So when you walk into the room." }
      assert.match(
        renderNightReport({ ...facts, decode: { ...rescued, app } }),
        /the joined result is clean\. In the app that is the line at 14:02, “So when you walk into the room\.”\./,
      )
    })

    it("says it ran away again after a second restart", () => {
      const twice = { ...rescued, restarts: [first, { onset: 582, prefix: "Matt Abrahams: ", offset: 580 }] }
      assert.match(
        renderNightReport({ ...facts, decode: twice }),
        /restarted there; it ran away again from 9:42\.0 and was restarted again, and the joined result is clean/,
      )
    })

    it("says an episode that could not be rescued is abandoned, and why the restarts stopped", () => {
      const failed = {
        failed: true,
        onset: 600,
        prefix: "Matt Abrahams: ",
        reason: "limit",
        restarts: [first, { onset: 582, prefix: "Matt Abrahams: ", offset: 580 }],
      }
      const out = renderNightReport({
        ...facts,
        dai: true,
        adsNotCut: ["Self-check failed (delta 6.02s > tolerance 3s)"],
        commit: null,
        commitBlockers: ["decode ran away", "ads not cut"],
        decode: failed,
      })
      assert.match(
        out,
        /\*\*Ads\*\*: not cut.*Nothing to cut: the ads were searched for in the runaway transcript, and this episode has to be given up, see Decoding\n/,
      )
      assert.doesNotMatch(out, /retrim\.ts --cut/)
      assert.match(
        out,
        /\*\*Decoding\*\*: whisper ran away from 1:17\.7 of the original audio \(every line gains “Matt Abrahams: ”\); two restarts did not help \(after the second, from 9:42\.0, it ran away again from 10:00\.0\)\. Not committed: the captions are unusable and the run cannot be resumed\. Give this episode up\./,
      )
      assert.match(out, /not committed: decode ran away; ads not cut/)
    })

    it("says a restart that stopped short was not used", () => {
      const failed = {
        failed: true,
        onset: 77.68,
        prefix: "Matt Abrahams: ",
        reason: "short",
        reached: 75,
        restarts: [],
      }
      assert.match(
        renderNightReport({ ...facts, decode: failed }),
        /the decode restarted 2 seconds earlier stopped at 1:15\.0, shorter than the first one, so it was not used\. Not committed/,
      )
    })

    it("says why it never restarted when the onset was in the first two seconds", () => {
      const failed = { failed: true, onset: 1.5, prefix: "Kyle Dagelon: ", reason: "at-start", restarts: [] }
      assert.match(
        renderNightReport({ ...facts, decode: failed }),
        /whisper ran away from 0:01\.5 of the original audio \(every line gains “Kyle Dagelon: ”\); it starts within the first 2 seconds, so restarting would repeat the same run\./,
      )
    })
  })

  it("names the reasons when it did not commit", () => {
    const blocked = renderNightReport({ ...facts, commit: null, commitBlockers: ["the tests have not passed"] })
    assert.match(blocked, /not committed: the tests have not passed/)
  })
})
