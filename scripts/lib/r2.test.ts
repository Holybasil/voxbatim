import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { describe, it } from "node:test"

import {
  PART_BYTES,
  R2_VARS,
  audioKey,
  backupPlan,
  etagMatches,
  expectedEtag,
  keyFromUrl,
  normalizeEtag,
  parseContentRangeTotal,
  publicCopyVerdict,
  publicUrl,
  s3Url,
} from "./r2.ts"

/*
 * Only the pure half is covered here. Upload, download and the backup guard all need credentials and
 * a network, which is the same line the rest of scripts/lib draws — the modules that decide things
 * are tested, the modules that perform I/O are exercised by running the pipeline.
 */

const BASE = "https://audio.example.com"

describe("audioKey", () => {
  const md5 = "0cc175b9c0f1b6a831c399e269772661"

  it("names the object after the slug and its bytes", () => {
    assert.equal(audioKey("friendship-breakups", md5), "podcast-folder/friendship-breakups/index.0cc175b9.mp3")
  })

  it("gives different bytes a different key", () => {
    assert.notEqual(audioKey("x", md5), audioKey("x", "92eb5ffee6ae2fec3ad71c777531578f"))
  })

  it("throws rather than building a key with an empty segment", () => {
    assert.throws(() => audioKey("", md5), /no slug/)
    assert.throws(() => audioKey(undefined, md5), /no slug/)
  })

  it("throws without the bytes' md5", () => {
    assert.throws(() => audioKey("x", undefined as never), /md5/)
    assert.throws(() => audioKey("x", "index"), /md5/)
  })
})

describe("keyFromUrl", () => {
  it("reads the key back out of a public URL", () => {
    assert.equal(keyFromUrl(`${BASE}/podcast-folder/x/index.0cc175b9.mp3`, BASE), "podcast-folder/x/index.0cc175b9.mp3")
    assert.equal(keyFromUrl(`${BASE}/podcast-folder/x/index.mp3`, `${BASE}/`), "podcast-folder/x/index.mp3")
  })

  it("undoes publicUrl's encoding", () => {
    assert.equal(keyFromUrl(publicUrl("a b/c?d.mp3", BASE), BASE), "a b/c?d.mp3")
  })

  it("answers null for audio that is not in the bucket", () => {
    assert.equal(keyFromUrl("https://cdn.example.com/podcast-folder/x/index.mp3", BASE), null)
    assert.equal(keyFromUrl("/podcast-folder/x/index.mp3", BASE), null)
    assert.equal(keyFromUrl(undefined, BASE), null)
  })
})

describe("publicUrl", () => {
  it("joins base and key", () => {
    assert.equal(publicUrl("podcast-folder/x/index.mp3", BASE), `${BASE}/podcast-folder/x/index.mp3`)
  })

  it("tolerates a trailing slash on the base", () => {
    // Copying the value out of the Cloudflare dashboard is how the slash gets there, and the 404 it
    // causes reads like a missing file rather than a malformed setting.
    assert.equal(publicUrl("a/b.mp3", "https://audio.example.com/"), "https://audio.example.com/a/b.mp3")
    assert.equal(publicUrl("a/b.mp3", "https://audio.example.com///"), "https://audio.example.com/a/b.mp3")
  })

  it("keeps path separators instead of encoding them", () => {
    // encodeURIComponent over the whole key would address a different, flat object.
    const url = publicUrl("podcast-folder/some-slug/index.mp3", BASE)
    assert.ok(url.includes("/podcast-folder/some-slug/index.mp3"))
    assert.ok(!url.includes("%2F"))
  })

  it("encodes characters that would otherwise change the path", () => {
    assert.equal(publicUrl("a b/c?d.mp3", BASE), `${BASE}/a%20b/c%3Fd.mp3`)
  })

  it("throws without a base rather than emitting a relative URL", () => {
    // A relative audioURL would silently resolve against the site origin and 404 after the migration.
    assert.throws(() => publicUrl("a/b.mp3", ""), /R2_PUBLIC_BASE/)
    assert.throws(() => publicUrl("a/b.mp3", undefined), /R2_PUBLIC_BASE/)
  })
})

describe("s3Url", () => {
  it("addresses the account endpoint, bucket, then key", () => {
    assert.equal(
      s3Url("acct123", "voxbatim-audio", "podcast-folder/x/index.mp3"),
      "https://acct123.r2.cloudflarestorage.com/voxbatim-audio/podcast-folder/x/index.mp3",
    )
  })

  it("keeps key separators here too", () => {
    assert.ok(!s3Url("a", "b", "x/y/z.mp3").includes("%2F"))
  })
})

const md5 = bytes => createHash("md5").update(bytes).digest("hex")
const bytesOf = n => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7) % 256))

describe("normalizeEtag", () => {
  it("unquotes and lowercases a single-part or multipart ETag", () => {
    assert.equal(normalizeEtag('"D41D8CD98F00B204E9800998ECF8427E"'), "d41d8cd98f00b204e9800998ecf8427e")
    assert.equal(normalizeEtag("d41d8cd98f00b204e9800998ecf8427e"), "d41d8cd98f00b204e9800998ecf8427e")
    assert.equal(normalizeEtag('"d41d8cd98f00b204e9800998ecf8427e-3"'), "d41d8cd98f00b204e9800998ecf8427e-3")
  })

  it("returns null for anything else", () => {
    assert.equal(normalizeEtag(null), null)
    assert.equal(normalizeEtag(""), null)
    assert.equal(normalizeEtag('"not-a-hash"'), null)
  })
})

describe("expectedEtag", () => {
  it("is the plain MD5 up to one part", () => {
    const body = bytesOf(1000)
    assert.equal(expectedEtag(body), md5(body))
  })

  it("is the MD5 of the parts' MD5s, with the part count, above one part", () => {
    const body = bytesOf(PART_BYTES * 2 + 5)
    const digests = [0, PART_BYTES, PART_BYTES * 2].map(at =>
      createHash("md5")
        .update(body.subarray(at, at + PART_BYTES))
        .digest(),
    )
    assert.equal(expectedEtag(body), `${md5(Buffer.concat(digests))}-3`)
  })
})

describe("etagMatches", () => {
  const big = bytesOf(PART_BYTES + 1)

  it("compares a single-part ETag with the MD5, whatever the size", () => {
    assert.equal(etagMatches(`"${md5(big)}"`, big), true)
    assert.equal(etagMatches(`"${md5(bytesOf(10))}"`, big), false)
  })

  it("compares a multipart ETag cut at PART_BYTES", () => {
    assert.equal(etagMatches(`"${expectedEtag(big)}"`, big), true)
    const other = Buffer.from(big)
    other[0] ^= 1
    assert.equal(etagMatches(`"${expectedEtag(other)}"`, big), false)
  })

  it("says null when the part count shows another part size", () => {
    assert.equal(etagMatches('"d41d8cd98f00b204e9800998ecf8427e-7"', big), null)
  })

  it("says null when there is no usable ETag", () => {
    assert.equal(etagMatches(null, big), null)
    assert.equal(etagMatches('"not-a-hash"', big), null)
  })
})

describe("parseContentRangeTotal", () => {
  it("takes the total after the slash, not the slice length", () => {
    // The slice here is 1024 bytes; 70274656 is the object. Comparing the slice would pass always.
    assert.equal(parseContentRangeTotal("bytes 0-1023/70274656"), 70274656)
  })

  it("returns null when the header is absent or the total is unknown", () => {
    assert.equal(parseContentRangeTotal(null), null)
    assert.equal(parseContentRangeTotal(undefined), null)
    assert.equal(parseContentRangeTotal(""), null)
    assert.equal(parseContentRangeTotal("bytes 0-1023/*"), null)
  })
})

describe("publicCopyVerdict", () => {
  const FRESH = { etag: "8075fccc2697beaf52b4647304a91202", bytes: 70274656 }

  it("passes when the served ETag is the one just uploaded", () => {
    const v = publicCopyVerdict({ etag: `"${FRESH.etag}"`, total: FRESH.bytes }, FRESH)
    assert.deepEqual(v, { stale: false, checked: true })
  })

  it("passes a multipart upload's ETag", () => {
    const fresh = { etag: "8075fccc2697beaf52b4647304a91202-9", bytes: 70274656 }
    const v = publicCopyVerdict({ etag: `"${fresh.etag}"`, total: fresh.bytes }, fresh)
    assert.deepEqual(v, { stale: false, checked: true })
  })

  it("catches the real incident: a previous upload still on the edge", () => {
    // Measured 2026-09-07. Both signals disagree at once, and the ETag is the one reported.
    const v = publicCopyVerdict({ etag: '"dde0ebebee11587d913a49c39f8f3e59"', total: 72736958 }, FRESH)
    assert.equal(v.stale, true)
    assert.match(v.detail!, /dde0ebeb/)
  })

  it("calls a different ETag stale even when the size matches", () => {
    const v = publicCopyVerdict({ etag: '"d41d8cd98f00b204e9800998ecf8427e-3"', total: FRESH.bytes }, FRESH)
    assert.equal(v.stale, true)
    assert.match(v.detail!, /d41d8cd9/)
  })

  it("falls back to the size when the ETag is unusable", () => {
    const v = publicCopyVerdict({ etag: "W/whatever", total: 72736958 }, FRESH)
    assert.equal(v.stale, true)
    assert.match(v.detail!, /72736958 bytes/)
  })

  it("reports checked:false rather than a pass when nothing was comparable", () => {
    // "Could not tell" must not read as "matches" — that is the mistake HEAD made in the incident.
    const v = publicCopyVerdict({ etag: null, total: null }, FRESH)
    assert.deepEqual(v, { stale: false, checked: false })
  })
})

describe("R2_VARS", () => {
  it("names every variable the module reads", () => {
    // The list is what the missing-configuration error prints. If a variable is read but not listed,
    // the error names the wrong fix and sends someone to the wrong dashboard page.
    assert.deepEqual(R2_VARS, [
      "R2_ACCOUNT_ID",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_BUCKET",
      "R2_PUBLIC_BASE",
    ])
  })
})

describe("backupPlan", () => {
  it("relies on R2 whenever R2 already holds the audio", () => {
    assert.equal(backupPlan({ inR2: true, committed: true }), "r2")
    assert.equal(backupPlan({ inR2: true, committed: false }), "r2")
  })

  it("keeps a local copy for an episode that was never uploaded or committed", () => {
    assert.equal(backupPlan({ inR2: false, committed: false }), "local")
  })

  it("refuses a committed episode whose audio is missing from R2", () => {
    assert.equal(backupPlan({ inR2: false, committed: true }), "refuse")
  })
})
