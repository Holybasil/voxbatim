/**
 * Tests for the pure half of `feed.mjs`.
 *
 * `getJson`, `getText`, `lookupShow`, `lookupEpisode` and `resolveEpisode` are network reads and stay
 * uncovered on purpose — mocking `fetch` here would make the mock the thing under test, the same
 * reason the API route handlers are `curl`-only. What that leaves untested is *which* URL is fetched;
 * what it leaves tested is every decision made about the bytes that come back.
 */
import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  attrsOf,
  decodeEntities,
  episodeInList,
  episodeNotInFeed,
  episodeOutOfWindow,
  extractFromItem,
  findItem,
  findItemByAudioURL,
  findItemByGuid,
  parseAppleUrl,
  stripHtml,
} from "./feed.mjs"

const item = ({ guid = "guid-1", title = "An Episode", audio = "https://cdn.example.com/ep.mp3", extra = "" } = {}) => `
  <guid isPermaLink="false">${guid}</guid>
  <title>${title}</title>
  <enclosure url="${audio}" type="audio/mpeg" length="123"/>
  ${extra}
`

const feed = (...items) => `<rss><channel>${items.map(i => `<item>${i}</item>`).join("")}</channel></rss>`

describe("parseAppleUrl", () => {
  it("pulls the show id and the episode trackId out of an episode link", () => {
    assert.deepEqual(parseAppleUrl("https://podcasts.apple.com/us/podcast/a-show/id1234567890?i=1000654321"), {
      showId: "1234567890",
      trackId: "1000654321",
    })
  })

  it("refuses a show page, which has no ?i=", () => {
    assert.throws(() => parseAppleUrl("https://podcasts.apple.com/us/podcast/a-show/id1234567890"), /episode ID/)
  })

  it("refuses a link with no show id", () => {
    assert.throws(() => parseAppleUrl("https://example.com/nope?i=1000654321"), /show ID/)
  })
})

describe("episodeInList", () => {
  const list = [
    {
      slug: "short-hand-picked-slug",
      url: "https://podcasts.apple.com/us/podcast/a-show/id1809663079?i=1000795938734",
    },
    { slug: "other", url: "https://podcasts.apple.com/us/podcast/b-show/id1627920305?i=1000781240135&uo=4" },
    { slug: "no-url" },
  ]

  it("finds the entry carrying the trackId, whatever slug it was ingested under", () => {
    assert.equal(episodeInList(list, "1000795938734")?.slug, "short-hand-picked-slug")
    assert.equal(episodeInList(list, "1000781240135")?.slug, "other")
  })

  it("matches the whole trackId, never a prefix of it", () => {
    assert.equal(episodeInList(list, "1000795"), null)
  })

  it("returns null when no entry carries it", () => {
    assert.equal(episodeInList(list, "1000000000001"), null)
    assert.equal(episodeInList([], "1000795938734"), null)
  })
})

describe("decodeEntities", () => {
  it("decodes named, numeric and both apostrophe spellings", () => {
    assert.equal(decodeEntities("a &lt;b&gt; &quot;c&quot; &apos;d&apos; &#39;e&#39; &#8217;"), `a <b> "c" 'd' 'e' ’`)
  })

  it("decodes `&amp;` last, so `&amp;lt;` survives as text rather than becoming a tag", () => {
    // Ordering is load-bearing: decoding & first would turn "&amp;lt;" into "<" in two passes.
    assert.equal(decodeEntities("&amp;lt;"), "&lt;")
  })
})

describe("stripHtml", () => {
  it("removes tags, decodes entities and collapses the whitespace left behind", () => {
    assert.equal(stripHtml("<p>Hello   <b>there</b>&amp;<i>you</i></p>"), "Hello there & you")
  })
})

describe("attrsOf", () => {
  it("reads double-quoted attributes and decodes their entities", () => {
    assert.deepEqual(attrsOf('<podcast:transcript url="https://x/y?a=1&amp;b=2" type="text/vtt"/>'), {
      url: "https://x/y?a=1&b=2",
      type: "text/vtt",
    })
  })

  it("keeps namespaced and hyphenated attribute names intact", () => {
    assert.deepEqual(attrsOf('<tag xml:lang="en" data-foo="bar"/>'), { "xml:lang": "en", "data-foo": "bar" })
  })
})

describe("findItemByGuid", () => {
  it("returns the item whose text carries the guid", () => {
    const xml = feed(item({ guid: "a", title: "First" }), item({ guid: "b", title: "Second" }))
    assert.ok(findItemByGuid(xml, "b").includes("Second"))
  })

  it("returns null when no item carries it", () => {
    assert.equal(findItemByGuid(feed(item()), "nope"), null)
  })

  /*
   * Matched against the `<guid>` element, not the item's whole XML.
   *
   * Since the title fallback was removed this is the only matcher, so a loose `includes` has nothing
   * behind it: an episode whose `<link>` or description happens to contain another episode's guid
   * would be ingested under the wrong slug, with correct-looking audio and captions.
   */
  it("does not match a guid that appears somewhere else in a different item", () => {
    const decoy = `<guid>decoy</guid><link>https://x/watch?ref=wanted-guid</link><title>Wrong</title>`
    const real = item({ guid: "wanted-guid", title: "Right" })
    assert.ok(findItemByGuid(feed(decoy, real), "wanted-guid").includes("Right"))
  })

  it("matches the whole guid, not a prefix of a longer one", () => {
    const xml = feed(item({ guid: "abc123", title: "Longer" }), item({ guid: "abc", title: "Exact" }))
    assert.ok(findItemByGuid(xml, "abc").includes("Exact"))
  })

  it("looks through CDATA, which real feeds wrap guids in", () => {
    /*
     * Not hypothetical. The first live feed this was checked against — Anything Goes — writes
     * `<guid isPermaLink="false"><![CDATA[2dbd…]]></guid>` on every item, and the first version of
     * this function compared the raw `<![CDATA[…]]>` text and matched nothing.
     */
    const xml = `<rss><channel><item>
      <guid isPermaLink="false"><![CDATA[2dbd0b18-06d5-11f1-8a82-b398c0a16d04]]></guid>
      <title>Wrapped</title>
    </item></channel></rss>`
    assert.ok(findItemByGuid(xml, "2dbd0b18-06d5-11f1-8a82-b398c0a16d04").includes("Wrapped"))
  })

  it("returns null for a feed with no items at all", () => {
    assert.equal(findItemByGuid("<rss><channel></channel></rss>", "a"), null)
  })

  /*
   * There used to be a "fall back to matching by title" branch here, reached when the iTunes lookup
   * returned null. It could never run: the title came from `ep.trackName` and `ep` is null in exactly
   * that case, so both call sites passed `null` and got `null` back, then reported "neither guid nor
   * title matched" — true, and misleading, because neither was ever *tried*. Callers now stop at the
   * lookup with `episodeOutOfWindow`, and this takes a guid rather than an options bag.
   */
  it("treats a missing guid as no match rather than matching something", () => {
    assert.equal(findItemByGuid(feed(item()), undefined), null)
    assert.equal(findItemByGuid(feed(item()), null), null)
    assert.equal(findItemByGuid(feed(item()), ""), null)
  })
})

describe("findItemByAudioURL", () => {
  it("returns the item whose enclosure names the same file", () => {
    const xml = feed(
      item({ audio: "https://cdn.example.com/a.mp3", title: "A" }),
      item({ audio: "https://cdn.example.com/b.mp3", title: "B" }),
    )
    assert.ok(findItemByAudioURL(xml, "https://cdn.example.com/b.mp3").includes("B"))
  })

  /*
   * The query string is where ad-tracking and session parameters live, and iTunes' `episodeUrl` and
   * the feed's `<enclosure url>` do not have to agree on them. The path is what names the file.
   */
  it("ignores the query string and the fragment on both sides", () => {
    const xml = feed(item({ audio: "https://cdn.example.com/ep.mp3?aid=rss_feed&amp;feed=xyz", title: "Tracked" }))
    assert.ok(findItemByAudioURL(xml, "https://cdn.example.com/ep.mp3?listenerId=99#t=0").includes("Tracked"))
  })

  it("decodes the entities a feed writes its enclosure URLs with", () => {
    const xml = feed(item({ audio: "https://cdn.example.com/ep.mp3?a=1&amp;b=2", title: "Escaped" }))
    assert.ok(findItemByAudioURL(xml, "https://cdn.example.com/ep.mp3").includes("Escaped"))
  })

  /*
   * The one way this matcher could go from "did not find it" to "found the wrong episode". Dropping
   * the query string is what makes tracking parameters harmless and is also what could make two items
   * look alike, so an ambiguous path is refused rather than resolved to the first hit. Same failure
   * `findItemByGuid` scopes to the `<guid>` element to avoid: a wrong episode under the right slug.
   */
  it("refuses an ambiguous path rather than picking the first item", () => {
    const xml = feed(
      item({ audio: "https://cdn.example.com/ep.mp3?part=1", title: "One" }),
      item({ audio: "https://cdn.example.com/ep.mp3?part=2", title: "Two" }),
    )
    assert.equal(findItemByAudioURL(xml, "https://cdn.example.com/ep.mp3"), null)
  })

  it("returns null when nothing matches, and when there is nothing to match on", () => {
    assert.equal(findItemByAudioURL(feed(item()), "https://cdn.example.com/other.mp3"), null)
    assert.equal(findItemByAudioURL(feed(item()), undefined), null)
    assert.equal(findItemByAudioURL(feed(item()), ""), null)
    assert.equal(findItemByAudioURL("<rss><channel></channel></rss>", "https://cdn.example.com/ep.mp3"), null)
  })
})

describe("findItem", () => {
  it("prefers the guid when it matches", () => {
    const xml = feed(
      item({ guid: "wanted", audio: "https://cdn.example.com/a.mp3", title: "ByGuid" }),
      item({ guid: "other", audio: "https://cdn.example.com/b.mp3", title: "ByAudio" }),
    )
    assert.ok(findItem(xml, { guid: "wanted", audioURL: "https://cdn.example.com/b.mp3" }).includes("ByGuid"))
  })

  /*
   * The case this fallback was added for. Apple keeps its own copy of each guid and nothing tells it
   * when the publisher rewrites them. Measured against No Stupid Questions on 2026-09-11: 43 of the
   * 200 episodes iTunes returns still carried a guid the feed knew, and 200 of 200 matched by audio
   * URL. Without this the show cannot be ingested at all.
   */
  it("falls back to the audio URL when the feed has rewritten its guids", () => {
    const xml = feed(
      item({ guid: "rewritten-by-the-host", audio: "https://cdn.example.com/ep.mp3", title: "Still findable" }),
    )
    assert.ok(
      findItem(xml, { guid: "apples-stale-copy", audioURL: "https://cdn.example.com/ep.mp3" }).includes(
        "Still findable",
      ),
    )
  })

  it("returns null when neither anchor matches", () => {
    assert.equal(findItem(feed(item()), { guid: "nope", audioURL: "https://cdn.example.com/other.mp3" }), null)
    assert.equal(findItem(feed(item()), {}), null)
    assert.equal(findItem(feed(item())), null)
  })
})

describe("episodeNotInFeed", () => {
  it("names the trackId and the guid that was tried, and says the audio URL was tried too", () => {
    const message = episodeNotInFeed("1000654321", "abc-123")
    assert.match(message, /1000654321/)
    assert.match(message, /abc-123/)
    assert.match(message, /audio/i)
  })
})

describe("episodeOutOfWindow", () => {
  it("names the trackId and the real cause, not the feed", () => {
    const message = episodeOutOfWindow("1000654321")
    assert.match(message, /1000654321/)
    assert.match(message, /200/)
    // The old message sent the reader to check the feed, where nothing was wrong.
    assert.doesNotMatch(message, /neither guid nor title matched/)
  })
})

describe("extractFromItem", () => {
  it("reads the enclosure URL", () => {
    assert.equal(extractFromItem(item()).audioURL, "https://cdn.example.com/ep.mp3")
  })

  it("is null rather than throwing when there is no enclosure", () => {
    assert.equal(extractFromItem("<title>No audio</title>").audioURL, null)
  })

  it("prefers itunes:summary over description", () => {
    const both = "<itunes:summary>Summary text</itunes:summary><description>Description text</description>"
    assert.equal(extractFromItem(both).description, "Summary text")
    assert.equal(extractFromItem("<description>Description text</description>").description, "Description text")
  })

  it("prefers a VTT transcript over an SRT one", () => {
    const extra =
      '<podcast:transcript url="https://x/a.srt" type="application/x-subrip"/>' +
      '<podcast:transcript url="https://x/a.vtt" type="text/vtt"/>'
    const { transcript, transcriptCount } = extractFromItem(item({ extra }))
    assert.equal(transcript.url, "https://x/a.vtt")
    assert.equal(transcriptCount, 2)
  })

  it("falls back to the first transcript of any type, since ad detection reads only its text", () => {
    const json = '<podcast:transcript url="https://x/a.json" type="application/json"/>'
    assert.equal(extractFromItem(item({ extra: json })).transcript.type, "application/json")

    const srt = '<podcast:transcript url="https://x/a.srt" type="application/x-subrip"/>'
    assert.equal(extractFromItem(item({ extra: srt })).transcript.type, "application/x-subrip")
  })

  it("is null with no transcript element", () => {
    const { transcript, transcriptCount } = extractFromItem(item())
    assert.equal(transcript, null)
    assert.equal(transcriptCount, 0)
  })
})
