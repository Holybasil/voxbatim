/**
 * Invariants over the shipped episode files.
 *
 * These cannot tell you the captions match the audio — that needs ears. What they lock down is the
 * shape of index.csv and its agreement with index.json, which is where a bad tooling run shows up
 * first.
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, it } from "node:test"
import Papa from "papaparse"

import { isCoverBlur } from "../../shared/cover-blur.ts"
import { translationFile } from "../../shared/language.ts"
import { splitWords } from "./align-words.ts"
import { readCsv } from "./csv.ts"
import { timestampToSeconds } from "./vtt-to-sentences.ts"
import { offsetsByRow } from "./word-times.ts"

const OUT_ROOT = "public/podcast-folder"
const TRANSLATION_FILE = translationFile(JSON.parse(readFileSync("shared/settings.json", "utf-8")).language)
/**
 * Lines are not required to be contiguous: sub-second seams left by sentence splitting are normal
 * and the player skips them. A larger gap is not — PodcastRollingCaptions seeks across it, so real
 * audio disappears. Measured maximum in the shipped data is 1.04s.
 */
const MAX_GAP_SECONDS = 1.5

const slugs = JSON.parse(readFileSync(join(OUT_ROOT, "index.json"), "utf-8")).map(e => e.slug)
const captionedFolders = readdirSync(OUT_ROOT).filter(
  name => statSync(join(OUT_ROOT, name)).isDirectory() && existsSync(join(OUT_ROOT, name, "index.csv")),
)

/**
 * How page.tsx parses index.csv, replicated exactly — same options, same filter.
 *
 * Two different parsers read this file: Papa.parse in the page, readCsv in the scripts. Both produce
 * the key that index.zh.json is looked up by, so they have to agree character for character. They
 * are separate implementations of separate escaping rules (Papa follows RFC 4180; readCsv splits on
 * the first two semicolons), and where they disagree the page silently renders a line English-only
 * while every script and test stays green. Hence the assertion below.
 */
const parseCsvAsThePageDoes = (raw: string) =>
  Papa.parse<{ startTime?: string; endTime?: string; text?: string }>(raw, {
    header: true,
    delimiter: ";",
    transformHeader: header =>
      ({ "Start Timestamp": "startTime", "End Timestamp": "endTime", Transcript: "text" })[header] ?? header,
  })
    .data.filter(s => s?.startTime && s?.endTime)
    .map(s => s.text)

describe("episode data", () => {
  it("lists every folder that has captions", () => {
    assert.deepEqual(
      captionedFolders.filter(name => !slugs.includes(name)),
      [],
    )
  })

  for (const slug of slugs) {
    describe(slug, () => {
      const dir = join(OUT_ROOT, slug)
      const raw = readFileSync(join(dir, "index.csv"), "utf-8")
      const meta = JSON.parse(readFileSync(join(dir, "index.json"), "utf-8"))
      const rows = readCsv(join(dir, "index.csv"))

      it("has no trailing newline", () => {
        assert.notEqual(raw.at(-1), "\n")
      })

      it("has at least one caption", () => assert.ok(rows.length > 0))

      it("reads identically through Papa.parse and readCsv", () => {
        // The sentence text is the translation key on both sides. If these ever diverge, the page
        // looks up a key translate.ts never wrote, and the only symptom is a missing translation.
        assert.deepEqual(
          parseCsvAsThePageDoes(raw),
          rows.map(r => r.text),
        )
      })

      it("uses timestamps with a fractional part", () => {
        // transToSeconds parses milliseconds off the tail; without a fraction "01:02" reads as 1.02s.
        for (const [i, r] of rows.entries()) {
          assert.match(r.startTime, /\.\d{1,3}$/, `line ${i + 1} start`)
          assert.match(r.endTime, /\.\d{1,3}$/, `line ${i + 1} end`)
        }
      })

      it("has every line ending after it starts", () => {
        for (const [i, r] of rows.entries())
          assert.ok(
            timestampToSeconds(r.endTime) > timestampToSeconds(r.startTime),
            `line ${i + 1}: ${r.startTime} → ${r.endTime}`,
          )
      })

      it("runs forwards with no gap over the seek threshold", () => {
        for (let i = 0; i + 1 < rows.length; i++) {
          const gap = timestampToSeconds(rows[i + 1].startTime) - timestampToSeconds(rows[i].endTime)
          assert.ok(gap >= 0, `line ${i + 1} overlaps line ${i + 2}`)
          assert.ok(gap <= MAX_GAP_SECONDS, `line ${i + 1}→${i + 2} gap ${gap.toFixed(2)}s > ${MAX_GAP_SECONDS}s`)
        }
      })

      /*
       * The episode page reads index.json with JSON.parse, so `podcastIntro` is `any` and the type
       * system cannot hold this: it hands `audioURL` straight to <audio src> with no fallback, and
       * the pre-migration fallback that used to be there was removed because it pointed at a
       * gitignored path — a missing field became a 404 that reads like a CDN fault. Same shape as
       * durationSeconds below: the guard belongs in the data, because nothing downstream can carry it.
       */
      it("has an absolute audioURL, which the page uses with no fallback", () => {
        assert.equal(typeof meta.audioURL, "string", "index.json is missing audioURL")
        assert.ok(
          meta.audioURL.startsWith("https://"),
          `audioURL should be an absolute URL into R2, got ${JSON.stringify(meta.audioURL)}`,
        )
      })

      /*
       * **This cannot be tightened into a real guarantee, and that is worth knowing rather than
       * discovering.** `durationSeconds` is the ffprobe measurement *rounded to a whole second*, so
       * it says nothing finer than ±0.5s about where the audio actually ends, and the mp3 is
       * gitignored — this suite cannot measure the file itself. The tolerance was `+ 1`, which
       * stacked on top of the rounding and admitted a caption ending up to ~1.5s past the real
       * audio. 0.5 is the tightest bound the rounding permits; the shipped library's worst case is
       * 0.35s (`friendship-breakups`, last caption 1858.351 against a measured 1858.351020).
       *
       * A caption that ends past its audio is not a cosmetic problem: `/collection` plays one
       * sentence and stops when the clock reaches its `endTime`, which is a moment `currentTime`
       * would never arrive at. **The protection that actually holds lives at runtime** — the frame
       * loop in `use-sentence-playback.ts` also exits on `audio.ended`. This test narrows the
       * window; it does not close it.
       */
      it("declares a duration the captions fit inside", () => {
        assert.equal(typeof meta.durationSeconds, "number", "index.json is missing durationSeconds")
        const lastEnd = timestampToSeconds(rows.at(-1)!.endTime)
        assert.ok(
          lastEnd <= meta.durationSeconds + 0.5,
          `last caption ends at ${lastEnd.toFixed(3)}s, past durationSeconds ${meta.durationSeconds}`,
        )
      })

      it("keeps adCuts consistent with the two durations", () => {
        if (!meta.adCuts) return
        const cut = meta.adCuts.reduce((sum, [s, e]) => sum + (e - s), 0)
        const remaining = meta.sourceDurationSeconds - cut
        assert.ok(
          Math.abs(remaining - meta.durationSeconds) <= 1,
          `sourceDuration ${meta.sourceDurationSeconds} − cuts ${cut.toFixed(2)} = ${remaining.toFixed(2)}, ` +
            `but durationSeconds is ${meta.durationSeconds}`,
        )
      })

      /*
       * index.words.json is keyed by the English sentence too, and its values are one integer per
       * whitespace token — the caption row zips them onto the words it renders with no string
       * matching at all, so a wrong length is a wrong highlight rather than an error.
       *
       * Skipped for an episode without one: untimed is a valid state, and the row simply falls back
       * to whole-sentence highlighting. Same rule index.zh.json follows below.
       */
      const wordsPath = join(dir, "index.words.json")
      if (existsSync(wordsPath)) {
        describe("word timings", () => {
          const file = JSON.parse(readFileSync(wordsPath, "utf-8"))
          const counts = new Map()
          for (const r of rows) counts.set(r.text, (counts.get(r.text) ?? 0) + 1)
          const repeats = file.repeats ?? {}
          const perRow = offsetsByRow(rows, file)

          it("has the expected shape", () => {
            assert.equal(typeof file.whisperModel, "string")
            assert.equal(typeof file.words, "object")
            assert.ok(repeats && typeof repeats === "object" && !Array.isArray(repeats), "repeats is not an object")
          })

          it("has no orphaned entries", () => {
            // The check that catches index.csv having been re-split or re-worded underneath it.
            const orphans = [
              ...Object.keys(file.words),
              ...Object.keys(repeats),
              ...Object.keys(file.apple ?? {}),
            ].filter(k => !counts.has(k))
            assert.deepEqual(
              orphans.slice(0, 3),
              [],
              `${orphans.length} timed sentence(s) match no current caption (first few shown)`,
            )
          })

          it("keys a line said once in words and a repeated line in repeats, one entry per occurrence", () => {
            for (const text of Object.keys(file.words).filter(k => counts.has(k)))
              assert.equal(
                counts.get(text),
                1,
                `${JSON.stringify(text.slice(0, 40))} is in words but said more than once`,
              )
            for (const [text, list] of Object.entries(repeats).filter(([k]) => counts.has(k))) {
              const label = JSON.stringify(text.slice(0, 40))
              assert.ok(counts.get(text) >= 2, `${label} is in repeats but said once`)
              assert.ok(!Object.hasOwn(file.words, text), `${label} is in both words and repeats`)
              assert.ok(Array.isArray(list), `${label} in repeats is not an array`)
              assert.equal(
                list.length,
                counts.get(text),
                `${label} has ${list.length} entries for ${counts.get(text)} lines`,
              )
            }
          })

          it("marks only timed lines as timed from Apple, true for a line said once and occurrences for a repeat", () => {
            const occurrence = new Map()
            const timedAt = new Map()
            rows.forEach(({ text }, i) => {
              const k = occurrence.get(text) ?? 0
              occurrence.set(text, k + 1)
              if (perRow[i]) timedAt.set(`${text}\u0000${k}`, true)
            })
            for (const [text, mark] of Object.entries(file.apple ?? {}).filter(([k]) => counts.has(k))) {
              const label = JSON.stringify(text.slice(0, 40))
              if (counts.get(text) === 1) {
                assert.equal(mark, true, `${label} is said once, so its mark must be true`)
                assert.ok(timedAt.has(`${text}\u00000`), `${label} is marked but has no times`)
                continue
              }
              assert.ok(
                Array.isArray(mark) && mark.length > 0,
                `${label} is repeated, so its mark must list occurrences`,
              )
              assert.equal(new Set(mark).size, mark.length, `${label} lists an occurrence twice`)
              for (const k of mark) {
                assert.ok(Number.isInteger(k) && k >= 0 && k < counts.get(text), `${label} marks occurrence ${k}`)
                assert.ok(timedAt.has(`${text}\u0000${k}`), `${label} occurrence ${k} is marked but has no times`)
              }
            }
          })

          it("gives every word of a timed line exactly one offset", () => {
            for (const [i, offsets] of perRow.entries()) {
              if (offsets === null) continue
              const text = rows[i].text
              assert.ok(Array.isArray(offsets), `${JSON.stringify(text.slice(0, 40))} is not an array`)
              assert.equal(
                offsets.length,
                splitWords(text).length,
                `${JSON.stringify(text.slice(0, 40))} has ${offsets.length} offsets for ${splitWords(text).length} words`,
              )
            }
          })

          it("runs forwards and every word lands inside its own line", () => {
            /*
             * The line's own duration, with no tolerance — a word timed past the end of its line can
             * never be highlighted, because the line stops being current first and the word simply
             * stays dim for good.
             *
             * This shipped broken and was found by ear: 21 of 263 lines on this episode, 43 words,
             * worst case 1.52s past the end. It could not be seen before word timings existed —
             * whole-sentence highlighting looks identical whether the boundary is right or two
             * seconds early. `scripts/retime.ts` is what puts the boundaries back on the words, and
             * this is the check that says it was run.
             */
            for (const [i, offsets] of perRow.entries()) {
              if (offsets === null) continue
              const row = rows[i]
              const duration = (timestampToSeconds(row.endTime) - timestampToSeconds(row.startTime)) * 1000
              const label = `line ${i + 1} ${JSON.stringify(row.text.slice(0, 40))}`
              for (const [i, ms] of offsets.entries()) {
                assert.ok(Number.isInteger(ms) && ms >= 0, `${label} offset ${i} is ${ms}`)
                assert.ok(i === 0 || ms >= offsets[i - 1], `${label} offset ${i} goes backwards`)
                assert.ok(
                  ms <= duration,
                  `${label} word ${i + 1} is timed at ${ms}ms, past the line's ${duration.toFixed(0)}ms — ` +
                    `it can never light. Run scripts/retime.ts.`,
                )
              }
            }
          })
        })
      }

      /*
       * index.zh.json is keyed by the English sentence, so it and index.csv drift apart silently:
       * re-splitting the transcript changes sentence boundaries, and nothing in TypeScript or the
       * build notices that the page is now looking up translations that no longer exist.
       *
       * This is the only thing that catches it, and it is meant to go red the day sentences are
       * re-split. Re-run translate.ts then; it only translates the difference.
       *
       * Skipped for an episode with no index.zh.json: not yet translated is a valid state.
       */
      const zhPath = join(dir, TRANSLATION_FILE)
      if (!existsSync(zhPath)) return

      describe("translations", () => {
        const zh = JSON.parse(readFileSync(zhPath, "utf-8"))
        const unique = [...new Set(rows.map(r => r.text))]
        const has = s => typeof zh.translations?.[s] === "string" && zh.translations[s].trim()

        it("has the expected shape", () => {
          assert.equal(zh.version, 1, `unexpected ${TRANSLATION_FILE} version`)
          assert.equal(typeof zh.translations, "object")
        })

        it("covers every caption", () => {
          const missing = unique.filter(s => !has(s))
          assert.deepEqual(
            missing.slice(0, 3),
            [],
            `${missing.length} of ${unique.length} sentences untranslated (first few shown)`,
          )
        })

        it("has no orphaned translations", () => {
          const known = new Set(unique)
          const orphans = Object.keys(zh.translations ?? {}).filter(k => !known.has(k))
          assert.deepEqual(
            orphans.slice(0, 3),
            [],
            `${orphans.length} translation(s) match no current caption (first few shown)`,
          )
        })

        /*
         * U+FFFD is a decoding casualty, and every other check here passes straight over it. The
         * file parses, it is valid UTF-8, coverage is complete and no key is orphaned — the only
         * thing wrong is that a character is gone. It shipped for months: measured 2026-09-11,
         * **21 of 3940 translations across 6 of 7 episodes**, caused by `claude-cli.ts`
         * concatenating stdout Buffers without `setEncoding`, so a character straddling a chunk
         * boundary lost both halves. The root cause is fixed; this is what would catch the next one.
         *
         * Scoped to translations because they are the only Chinese this repository generates. A
         * caption is whisper's output through a file, and `retext.ts` is the only thing that
         * rewrites one.
         */
        it("has no replacement characters", () => {
          const damaged = Object.entries(zh.translations ?? {})
            .filter(([, v]) => typeof v === "string" && v.includes("�"))
            .map(([k, v]) => `${v}  ← ${k}`)
          assert.deepEqual(
            damaged.slice(0, 3),
            [],
            `${damaged.length} translation(s) contain U+FFFD, so a character was lost in decoding (first few shown)`,
          )
        })
      })
    })
  }
})

/**
 * The list file, which until now no test had opened at all.
 *
 * Everything above walks the per-episode directories; `public/podcast-folder/index.json` is a
 * different artifact and it is what every list page reads. Since the home, channel and episode-list
 * pages were rebuilt around it, three separate things depend on fields in here that nothing checked.
 */
describe("episode list index.json", () => {
  const list = JSON.parse(readFileSync(join(OUT_ROOT, "index.json"), "utf-8"))

  it("has an entry per episode directory", () => {
    assert.equal(list.length, slugs.length)
  })

  /**
   * `ListenPill` renders nothing at all when it can find no length — neither a stored one nor this
   * one. On a card that is not a missing number, it is a missing *play control*, and an episode card
   * without one collapses into something shaped like a channel card. The identity of the two card
   * types rests on this field being present, so the check belongs at ingest time rather than in the
   * component, where the only symptom would be a card that looks slightly wrong.
   */
  it("gives every episode a durationSeconds", () => {
    const missing = list.filter(e => typeof e.durationSeconds !== "number" || !Number.isFinite(e.durationSeconds))
    assert.deepEqual(
      missing.map(e => e.slug),
      [],
      "an episode with no length renders no play control, which makes its card look like a channel",
    )
  })

  /*
   * The list and the episode hold the same measurement twice, and only one of them is visible.
   * `duration` is a rounded display string, so a trim can change the audio and leave the string
   * looking right — a 182s cut still read "77m" — while `durationSeconds` stayed at the old value.
   * That number is what ListenPill subtracts for time remaining, what progressFraction divides by,
   * and what resumePosition compares against, so a stale copy overstates what is left and can resume
   * someone into the last seconds of an episode. Nothing in the app can notice; both align.ts and
   * retrim.ts wrote only the string until 2026-08-03.
   */
  it("keeps the list durationSeconds equal to the episode's own", () => {
    const drifted = list
      .map(e => ({
        slug: e.slug,
        list: e.durationSeconds,
        episode: JSON.parse(readFileSync(join(OUT_ROOT, e.slug, "index.json"), "utf-8")).durationSeconds,
      }))
      .filter(d => d.list !== d.episode)

    assert.deepEqual(drifted, [], "list durationSeconds is stale against the episode's index.json")
  })

  /**
   * `id` is the sort key for every list on the site — it is what "most recently added" means, and
   * `date` deliberately no longer participates. `ingest.ts` assigns one past the largest id the list
   * has ever had (`nextEpisodeId`), so this
   * holds today by convention with nothing enforcing it; a duplicate or a gap in the type would
   * reorder pages silently, with no error anywhere.
   */
  /**
   * A path is not a picture.
   *
   * `channelImageURL` points at a file this repository is responsible for, and nothing else checks
   * it is there: `next/image` on a missing local file returns a 400 and the page renders around it,
   * so deleting `public/channel-art/` gives every channel card a broken image and no error anywhere.
   * The same shape as `durationSeconds` above — a field being present says nothing about whether
   * what it names exists.
   */
  it("has the artwork behind every channelImageURL", () => {
    const referenced = [...new Set<string>(list.map(e => e.channelImageURL).filter(Boolean))]
    const missing = referenced.filter(url => !existsSync(join("public", url.replace(/^\//, ""))))
    assert.deepEqual(missing, [], "run scripts/fetch-channel-art.ts, or the channel cards are broken images")
  })

  it("gives every cover its placeholder grid", () => {
    const missing = list
      .filter(
        e =>
          !isCoverBlur(e.imageBlur) || (e.channelImageURL ? !isCoverBlur(e.channelImageBlur) : "channelImageBlur" in e),
      )
      .map(e => e.slug)
    assert.deepEqual(missing, [], "run scripts/cover-blurs.ts")
  })

  it("gives every episode a channelHost string", () => {
    const missing = list.filter(e => typeof e.channelHost !== "string").map(e => e.slug)
    assert.deepEqual(missing, [], "run scripts/fetch-channel-art.ts to write channelHost")
  })

  it("gives every episode a unique numeric id", () => {
    const ids = list.map(e => e.id)
    assert.deepEqual(
      ids.filter(id => typeof id !== "number" || !Number.isFinite(id)),
      [],
      "id is the sort anchor for every list page",
    )
    assert.equal(new Set(ids).size, ids.length, `duplicate id in the list: ${ids.join(", ")}`)
  })
})
