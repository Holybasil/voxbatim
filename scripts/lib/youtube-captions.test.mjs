import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  channelMatches,
  cleanCaptionText,
  parseYoutubeVtt,
  publisherShort,
  rankVideos,
  titleScore,
  videoContainment,
} from "./youtube-captions.mjs"

const SETTLED = " "

const ROLLING = [
  "WEBVTT",
  "Kind: captions",
  "Language: en",
  "",
  "00:00:00.000 --> 00:00:02.270 align:start position:0%",
  SETTLED,
  "You<00:00:00.400><c> have</c><00:00:00.680><c> built</c><00:00:01.120><c> and</c>",
  "",
  "00:00:02.270 --> 00:00:02.280 align:start position:0%",
  "You have built and",
  SETTLED,
  "",
  "00:00:02.280 --> 00:00:04.550 align:start position:0%",
  "You have built and",
  "that<00:00:02.440><c> can</c><00:00:02.600><c> build</c>",
  "",
  "00:00:04.550 --> 00:00:04.560 align:start position:0%",
  "that can build",
  SETTLED,
  "",
  "00:00:04.560 --> 00:00:06.790 align:start position:0%",
  "that can build",
  'seen?"',
  "",
  "00:00:06.790 --> 00:00:11.000 align:start position:0%",
  'seen?"',
  SETTLED,
  "",
  "00:00:11.000 --> 00:00:11.790 align:start position:0%",
  'seen?"',
  "&gt;&gt; Companies<00:00:11.320><c> think</c>",
  "",
  "00:00:11.790 --> 00:00:12.500 align:start position:0%",
  "&gt;&gt; Companies think",
  "[music]",
  "",
  "00:00:12.500 --> 00:00:14.000 align:start position:0%",
  "[music]",
  "See<00:00:12.960><c> you</c><00:00:13.040><c> soon.</c>",
  "",
].join("\n")

const EXPECTED = ["You have built and", "that can build", 'seen?"', "Companies think", "See you soon."]

const MANUAL = `WEBVTT

00:00:01.000 --> 00:00:03.000
First line of a cue
and its second line

00:00:03.000 --> 00:00:05.000
Next cue.
`

describe("parseYoutubeVtt — rolling auto-captions", () => {
  it("takes each new line once, including a line with no word timing", () => {
    assert.deepEqual(
      parseYoutubeVtt(ROLLING).map(l => l.text),
      EXPECTED,
    )
  })

  it("reads the same lines when the space marking a settled cue has been stripped", () => {
    assert.deepEqual(
      parseYoutubeVtt(ROLLING.replaceAll(`\n${SETTLED}\n`, "\n\n")).map(l => l.text),
      EXPECTED,
    )
  })

  it("skips a settled cue even when a pause makes it long", () => {
    const texts = parseYoutubeVtt(ROLLING).map(l => l.text)
    assert.equal(texts.filter(t => t === 'seen?"').length, 1)
  })

  it("keeps the cue start as the line's time", () => {
    assert.equal(parseYoutubeVtt(ROLLING)[1].start, 2.28)
  })

  it("keeps the last line when the file ends without a blank line", () => {
    assert.equal(parseYoutubeVtt(ROLLING.trimEnd()).at(-1).text, "See you soon.")
  })
})

describe("parseYoutubeVtt — plain captions", () => {
  it("joins every row of a cue", () => {
    assert.deepEqual(
      parseYoutubeVtt(MANUAL).map(l => l.text),
      ["First line of a cue and its second line", "Next cue."],
    )
  })
})

describe("cleanCaptionText", () => {
  it("drops speaker markers, sound tags and timing tags", () => {
    assert.equal(cleanCaptionText("&gt;&gt; Hi<00:00:01.000><c> there</c> [laughter] &amp; more"), "Hi there & more")
  })
})

describe("matching a video to an episode", () => {
  const episode = {
    name: "The playbook for building teams",
    publisher: "Lenny's Podcast: Product | Career",
    durations: [5445],
  }

  it("shortens a publisher to the show name", () => {
    assert.equal(publisherShort("Lenny's Podcast: Product | Career | Growth"), "Lenny's Podcast")
  })

  it("scores titles by shared words", () => {
    assert.equal(titleScore("The playbook for building teams | Adam Ward", episode.name), 1)
    assert.equal(titleScore("Something else entirely", episode.name), 0)
  })

  it("matches a channel to its show", () => {
    assert.ok(channelMatches("Lenny's Podcast", episode.publisher))
    assert.ok(!channelMatches("Some Other Show", episode.publisher))
  })

  it("puts a duration match ahead of a better title", () => {
    const ranked = rankVideos(
      [
        { id: "a", title: "The playbook for building teams (clip)", duration: 5100, channel: "Lenny's Podcast" },
        { id: "b", title: "Retitled upload", duration: 5447, channel: "Lenny's Podcast" },
      ],
      episode,
    )
    assert.deepEqual(
      ranked.map(v => v.id),
      ["b", "a"],
    )
  })

  it("drops a candidate far from every duration", () => {
    assert.deepEqual(rankVideos([{ id: "c", title: episode.name, duration: 600 }], episode), [])
  })

  it("drops a near-duration candidate whose title shares nothing", () => {
    assert.deepEqual(rankVideos([{ id: "d", title: "Unrelated", duration: 5300 }], episode), [])
  })

  it("lists each video once", () => {
    const v = { id: "e", title: episode.name, duration: 5445 }
    assert.equal(rankVideos([v, v], episode).length, 1)
  })
})

describe("videoContainment", () => {
  const ours = "we talked about how the team grew and why hiring is the hardest part of the job"

  it("is high for the same speech", () => {
    assert.ok(videoContainment(ours, `${ours} and then some more words at the end`) > 0.9)
  })

  it("is low for different speech", () => {
    assert.ok(videoContainment(ours, "a completely different conversation about cooking pasta at home") < 0.1)
  })

  it("is zero with too few words to compare", () => {
    assert.equal(videoContainment("hi", ours), 0)
  })
})
