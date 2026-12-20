import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  COMMAND_LINE_TOOLS,
  SAME_DELIVERY_MAX_MEDIAN_MS,
  SAME_DELIVERY_MIN_SHARE,
  compileEnvironments,
  deliveryProblem,
  jwtExpiry,
  parseEpisodeRef,
  parseTtml,
  sameDelivery,
  servedWords,
  transcriptText,
  transcriptsURL,
  ttmlAssetURL,
  ttmlSeconds,
} from "./apple-transcript.ts"
import { secondsToTimestamp, timestampToSeconds } from "./vtt-to-sentences.ts"

const word = (begin, end, text, extra = "") =>
  `<span begin="${begin}" end="${end}" podcasts:unit="word"${extra}>${text}</span>`

const ttml = (body, { metadata = "<metadata />", dur = "1:02:03.500" } = {}) =>
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:podcasts="http://podcasts.apple.com/transcript-ttml-internal" ' +
  `xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xml:lang="en"><head>${metadata}</head>` +
  `<body dur="${dur}"><div begin="0.1" end="1:02:03.400">${body}</div></body></tt>`

const agent = (id, name) =>
  `<ttm:agent type="person" xml:id="${id}"><ttm:name type="full">${name}</ttm:name></ttm:agent>`

describe("parseEpisodeRef", () => {
  it("reads the trackId and storefront from an episode link", () => {
    assert.deepEqual(parseEpisodeRef("https://podcasts.apple.com/gb/podcast/some-show/id1809663079?i=1000795938734"), {
      trackId: "1000795938734",
      storefront: "gb",
    })
  })

  it("takes a bare trackId on the US storefront", () => {
    assert.deepEqual(parseEpisodeRef(" 1000795938734 "), { trackId: "1000795938734", storefront: "us" })
  })

  it("defaults the storefront when the path carries none", () => {
    assert.equal(parseEpisodeRef("https://podcasts.apple.com/podcast/x/id1?i=2")!.storefront, "us")
  })

  it("refuses a show link, which has no episode in it", () => {
    assert.throws(() => parseEpisodeRef("https://podcasts.apple.com/us/podcast/x/id1809663079"), /no \?i=/)
  })

  it("refuses a link to anywhere else", () => {
    assert.throws(() => parseEpisodeRef("https://example.com/?i=123"), /Not an Apple Podcasts link/)
  })

  it("returns null for something that is neither, so the caller can try it as a slug", () => {
    assert.equal(parseEpisodeRef("how-meta-designed-muse-with-alex-cornell"), null)
  })
})

describe("transcriptsURL", () => {
  it("puts the storefront and trackId into the catalog path", () => {
    const url = new URL(transcriptsURL({ trackId: "42", storefront: "gb" }))
    assert.equal(url.pathname, "/v1/catalog/gb/podcast-episodes/42/transcripts")
    assert.equal(url.searchParams.get("fields"), "ttmlToken,ttmlAssetUrls")
  })
})

describe("ttmlAssetURL", () => {
  it("returns the TTML asset", () => {
    const body = { data: [{ attributes: { ttmlAssetUrls: { ttml: "https://x/t.ttml", signature: "https://x/s" } } }] }
    assert.equal(ttmlAssetURL(body), "https://x/t.ttml")
  })

  it("reports Apple's own errors", () => {
    assert.throws(
      () => ttmlAssetURL({ errors: [{ status: "404", code: "40400", title: "Not Found" }] }),
      /404 40400 Not Found/,
    )
  })

  it("says so when there is no transcript", () => {
    assert.throws(() => ttmlAssetURL({ data: [] }), /no transcript/)
    assert.throws(() => ttmlAssetURL(null), /no transcript/)
  })
})

describe("jwtExpiry", () => {
  const jwt = payload => `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`

  it("reads exp from the payload", () => {
    assert.equal(jwtExpiry(jwt({ iss: "x", exp: 1795000000 })), 1795000000)
  })

  it("returns null for anything that is not a JWT with an expiry", () => {
    assert.equal(jwtExpiry(jwt({ iss: "x" })), null)
    assert.equal(jwtExpiry("not-a-token"), null)
    assert.equal(jwtExpiry("a.%%%.c"), null)
    assert.equal(jwtExpiry(undefined), null)
  })
})

describe("ttmlSeconds", () => {
  it("reads seconds, minutes and hours", () => {
    assert.equal(ttmlSeconds("0.180"), 0.18)
    assert.equal(ttmlSeconds("2:47.000"), 167)
    assert.equal(ttmlSeconds("37:44.720"), 2264.72)
    assert.equal(ttmlSeconds("1:02:03.5"), 3723.5)
  })

  it("refuses anything else", () => {
    for (const bad of ["", "1:2:3:4", "12s", "-1.0", "1:x"]) assert.throws(() => ttmlSeconds(bad), /Unreadable/)
  })
})

describe("parseTtml", () => {
  it("reads sentences, words, times and speakers", () => {
    const parsed = parseTtml(
      ttml(
        '<p begin="0.1" end="3.0" ttm:agent="SPEAKER_1">' +
          `<span begin="0.1" end="1.2" podcasts:unit="sentence">${word("0.1", "0.5", "Hello")}${word("0.5", "1.2", "there.")}</span>` +
          `<span begin="1.3" end="3.0" podcasts:unit="sentence">${word("1.3", "3.0", "Bye.")}</span>` +
          "</p>" +
          '<p begin="3.1" end="1:02:03.400" ttm:agent="SPEAKER_2">' +
          `<span begin="3.1" end="1:02:03.400" podcasts:unit="sentence">${word("3.1", "1:02:03.400", "Right.")}</span>` +
          "</p>",
      ),
    )
    assert.equal(parsed.duration, 3723.5)
    assert.deepEqual(
      parsed.sentences.map(s => [s.speaker, s.start, s.end, s.text]),
      [
        ["SPEAKER_1", 0.1, 1.2, "Hello there."],
        ["SPEAKER_1", 1.3, 3, "Bye."],
        ["SPEAKER_2", 3.1, 3723.4, "Right."],
      ],
    )
    assert.deepEqual(parsed.sentences[0].words, [
      { start: 0.1, end: 0.5, text: "Hello" },
      { start: 0.5, end: 1.2, text: "there." },
    ])
  })

  it("decodes entities and ignores the attributes it does not need", () => {
    const parsed = parseTtml(
      ttml(
        '<p begin="0" end="2" ttm:agent="SPEAKER_1"><span begin="0" end="2" podcasts:unit="sentence" xml:lang="en">' +
          word("0", "1", "AT&amp;T&#x27;s") +
          word("1", "2", "chess.com", ' href="chess.com"') +
          "</span></p>",
      ),
    )
    assert.equal(parsed.sentences[0].text, "AT&T's chess.com")
  })

  it("keeps a speaker null when the paragraph names none", () => {
    const parsed = parseTtml(
      ttml(`<p begin="0" end="1"><span begin="0" end="1" podcasts:unit="sentence">${word("0", "1", "Hi.")}</span></p>`),
    )
    assert.equal(parsed.sentences[0].speaker, null)
  })

  it("reads past a speaker roster in the head and a body with no duration", () => {
    const parsed = parseTtml(
      ttml(
        '<p begin="0.08" end="3.5" ttm:agent="SPEAKER_1"><span begin="0.08" end="3.5" podcasts:unit="sentence" xml:lang="en">' +
          `${word("0.08", "1", "Inside")}${word("1", "3.5", "here.")}</span></p>`,
        {
          metadata: `<metadata><podcasts:agents>${agent("SPEAKER_1", "SPEAKER_01")}${agent("SPEAKER_2", "SPEAKER_00")}</podcasts:agents></metadata>`,
          dur: "None",
        },
      ),
    )
    assert.equal(parsed.duration, null)
    assert.deepEqual(
      parsed.sentences.map(s => [s.speaker, s.text]),
      [["SPEAKER_1", "Inside here."]],
    )
  })

  it("refuses a structure it does not recognise rather than guessing", () => {
    const sentence = inner =>
      `<p begin="0" end="1"><span begin="0" end="1" podcasts:unit="sentence">${inner}</span></p>`
    assert.throws(() => parseTtml(ttml(sentence("loose text"))), /text outside a word/)
    assert.throws(() => parseTtml(ttml(sentence(""))), /has no words/)
    assert.throws(() => parseTtml(ttml(sentence(word("0", "1", "  ")))), /empty word/)
    assert.throws(() => parseTtml(ttml(`<p>${word("0", "1", "x")}</p>`)), /word outside a sentence/)
    assert.throws(() => parseTtml(ttml("<p></span>")), /closes/)
    assert.throws(() => parseTtml(ttml("")), /no sentences/)
    assert.throws(() => parseTtml("<tt><body>"), /never closed/)
    const one = sentence(word("0", "1", "x"))
    assert.throws(
      () => parseTtml(ttml(one, { metadata: '<metadata><ttm:name type="full">SPEAKER_01</ttm:name></metadata>' })),
      /text outside a word/,
    )
    assert.throws(
      () => parseTtml(ttml(one, { metadata: `<metadata>${agent("SPEAKER_1", "SPEAKER_01")}</metadata>` })),
      /text outside a word/,
    )
    assert.throws(() => parseTtml(ttml(one, { dur: "soon" })), /Unreadable TTML time: soon/)
  })
})

describe("transcriptText", () => {
  it("prints one sentence per line with its start and speaker", () => {
    const text = transcriptText({
      sentences: [
        { start: 3725.9, speaker: "SPEAKER_2", text: "Right." },
        { start: 1, speaker: null, text: "Hi." },
      ],
    })
    assert.equal(text, "[01:02:05] SPEAKER_2: Right.\n[00:00:01] ?: Hi.\n")
  })
})

describe("servedWords", () => {
  const parsed = {
    sentences: [
      { start: 0, end: 3, speaker: "SPEAKER_1", words: [{ start: 1, end: 1.5, text: "Hello" }] },
      {
        start: 10,
        end: 14,
        speaker: "SPEAKER_2",
        words: [
          { start: 11, end: 11.4, text: "ad" },
          { start: 13, end: 13.5, text: "back" },
        ],
      },
    ],
  }

  it("moves every word onto the trimmed timeline", () => {
    assert.deepEqual(servedWords(parsed, []), [
      { start: 1, end: 1.5, text: "Hello" },
      { start: 11, end: 11.4, text: "ad" },
      { start: 13, end: 13.5, text: "back" },
    ])
  })

  it("drops words that fall inside a removed range and shifts the ones after it", () => {
    assert.deepEqual(servedWords(parsed, [[10.5, 12]]), [
      { start: 1, end: 1.5, text: "Hello" },
      { start: 11.5, end: 12, text: "back" },
    ])
  })
})

describe("deliveryProblem", () => {
  it("accepts Apple's audio within two seconds of the delivered one, which is the untrimmed length", () => {
    assert.equal(deliveryProblem({ duration: 4712.5 }, { durationSeconds: 4713 }), null)
    assert.equal(deliveryProblem({ duration: 2581 }, { durationSeconds: 2500, sourceDurationSeconds: 2582 }), null)
  })

  it("names both lengths when Apple transcribed another delivery", () => {
    assert.match(deliveryProblem({ duration: 2444.25 }, { durationSeconds: 2057 })!, /2444\.25s.*2057s/)
  })

  describe("when Apple's file does not say how long its audio was", () => {
    const LINES = 10
    const startOf = i => 10 * i + 5
    const textOf = i => `line ${i} has four words`
    const rows = Array.from({ length: LINES }, (_, i) => ({
      startTime: secondsToTimestamp(startOf(i)),
      endTime: secondsToTimestamp(startOf(i) + 4),
      text: textOf(i),
    }))
    const untimed = rows.map(() => null)
    const heard = ({ shift = 0, matched = LINES } = {}) => ({
      duration: null,
      sentences: Array.from({ length: LINES }, (_, i) => ({
        words: (i < matched ? textOf(i) : `something nobody said ${i}`)
          .split(" ")
          .map((text, k) => ({ start: startOf(i) + shift + k * 0.3, end: startOf(i) + shift + k * 0.3 + 0.25, text })),
      })),
    })
    const meta = { durationSeconds: 200 }

    it("accepts it as ours when enough lines open where Apple heard them", () => {
      assert.equal(deliveryProblem(heard(), meta, { rows, perRow: untimed }), null)
    })

    it(`needs ${SAME_DELIVERY_MIN_SHARE * 100}% of all lines located`, () => {
      assert.equal(SAME_DELIVERY_MIN_SHARE, 0.4)
      assert.equal(deliveryProblem(heard({ matched: 4 }), meta, { rows, perRow: untimed }), null)
      assert.match(
        deliveryProblem(heard({ matched: 3 }), meta, { rows, perRow: untimed })!,
        /states no audio length.*30%.*not the same delivery/,
      )
    })

    it(`needs the median gap within ${SAME_DELIVERY_MAX_MEDIAN_MS}ms, which refuses a timeline shifted wholesale`, () => {
      assert.equal(SAME_DELIVERY_MAX_MEDIAN_MS, 500)
      assert.equal(deliveryProblem(heard({ shift: 0.5 }), meta, { rows, perRow: untimed }), null)
      assert.match(deliveryProblem(heard({ shift: 0.6 }), meta, { rows, perRow: untimed })!, /0\.60s/)
      assert.match(deliveryProblem(heard({ shift: 12 }), meta, { rows, perRow: untimed })!, /100%.*12\.00s/)
    })

    it("opens each line on its first timed word, so a line not yet retimed gives the same answer", () => {
      const early = rows.map(r => ({ ...r, startTime: secondsToTimestamp(timestampToSeconds(r.startTime) - 2) }))
      assert.match(deliveryProblem(heard(), meta, { rows: early, perRow: untimed })!, /not the same delivery/)
      const perRow = rows.map(() => [2000, 2300, 2600, 2900, 3200])
      assert.equal(deliveryProblem(heard(), meta, { rows: early, perRow }), null)
    })

    it("refuses an episode with no lines as 0%, and needs the rows to judge at all", () => {
      assert.match(deliveryProblem(heard(), meta, { rows: [] })!, /only 0% of the lines/)
      assert.throws(() => deliveryProblem(heard(), meta), /needs the caption rows/)
    })

    it("compares on the served timeline, after the ads were cut", () => {
      const delivered = heard({ shift: 40 })
      assert.match(deliveryProblem(delivered, meta, { rows, perRow: untimed })!, /not the same delivery/)
      assert.equal(deliveryProblem(delivered, { ...meta, adCuts: [[0, 40]] }, { rows, perRow: untimed }), null)
    })
  })
})

describe("compileEnvironments", () => {
  it("tries the Command Line Tools after the chosen developer folder", () => {
    assert.deepEqual(compileEnvironments({ PATH: "/bin" }, true), [
      { PATH: "/bin" },
      { PATH: "/bin", DEVELOPER_DIR: COMMAND_LINE_TOOLS },
    ])
  })

  it("compiles once when the Command Line Tools are missing or already chosen", () => {
    assert.deepEqual(compileEnvironments({ PATH: "/bin" }, false), [{ PATH: "/bin" }])
    const chosen = { DEVELOPER_DIR: COMMAND_LINE_TOOLS }
    assert.deepEqual(compileEnvironments(chosen, true), [chosen])
  })
})

describe("sameDelivery", () => {
  it("takes an episode whose lines mostly place, close to Apple, as the same audio", () => {
    assert.equal(sameDelivery({ lines: 461, located: 353, medianMs: 200 }), true)
  })

  it("refuses one where few lines place, however close those few are", () => {
    assert.equal(sameDelivery({ lines: 542, located: 18, medianMs: 272 }), false)
    assert.equal(sameDelivery({ lines: 558, located: 157, medianMs: 237 }), false)
  })

  it("refuses one shifted wholesale", () => {
    assert.equal(sameDelivery({ lines: 375, located: 291, medianMs: 11840 }), false)
  })
})
