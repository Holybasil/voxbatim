#!/usr/bin/env node

/**
 * Apple Podcasts link → public/podcast-folder/<slug>/{index.json, index.csv, index.mp3, index.source.vtt}
 *
 * Usage:
 *   node scripts/ingest.ts <apple-podcasts-url> [--slug x] [--name "y"]
 *                           [--no-trim] [--cut a-b]…
 *
 * - Apple hosts no content; it is only an RSS directory. `id<N>` is the show ID, `?i=<N>` the episode trackId.
 * - Audio is hosted by the publisher but **must be downloaded and self-hosted**: publishers almost
 *   universally enable DAI (Dynamic Ad Insertion), every delivery has different bytes, and hotlinking
 *   misaligns captions against audio. The invariant is: the bytes transcribed == the bytes served.
 * - DAI-inserted ads are trimmed from the audio and captions together. The ranges come from aligning
 *   against the publisher <podcast:transcript>, which is authored against the ad-free master.
 *   See lib/ad-cuts.ts and lib/ad-seams.ts.
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  adFlagsFromCuts,
  checkSeams,
  clampCuts,
  cutSentences,
  keepRanges,
  seamReport,
  totalCutSeconds,
  usableMaster,
} from "./lib/ad-cuts.ts"
import { MODEL_DIR, MODEL_NAME, MODEL_PATH, planAdCuts } from "./lib/ad-seams.ts"
import { channelArtPath, channelArtURL, fetchChannelArt } from "./lib/channel-art.ts"
import { channelSlugFor } from "./lib/channel.ts"
import { COVER_SOURCE_SIZE, fetchCover } from "./lib/cover-art.ts"
import { refreshBlurs } from "./lib/cover-blur.ts"
import { writeCsv } from "./lib/csv.ts"
import { rescueDecode } from "./lib/decode-runaway.ts"
import { nextEpisodeId, usedMaxId } from "./lib/episode-ids.ts"
import {
  episodeInList,
  episodeNotInFeed,
  episodeOutOfWindow,
  extractFromItem,
  findItem,
  getText,
  lookupEpisode,
  lookupShow,
  parseAppleUrl,
} from "./lib/feed.ts"
import type { Span } from "./lib/silence.ts"
import { ffprobeDuration, remuxAudio, trimAudio } from "./lib/trim-audio.ts"
import { parseRange, parseVtt, vttToSentences } from "./lib/vtt-to-sentences.ts"
import { transcriptArgs } from "./lib/whisper-cache.ts"
import { whisperPrompt } from "./lib/whisper-prompt.ts"

const MODEL_MIN_BYTES = 1_000_000_000 // partial-download check: a complete model is ~1.6GB
const OUT_ROOT = "public/podcast-folder"
const DESCRIPTION_MAX = 160
/** Self-check tolerance in seconds: total trimmed duration should be ≈ delivered − feed-declared. */
const CUT_TOLERANCE = 3

const log = (...a) => console.log(...a)
const warn = (...a) => console.warn("⚠ ", ...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

/** Functions under lib/ always throw; this turns that into `✗ msg` and exits. */
const attempt = async (label, fn) => {
  try {
    return await fn()
  } catch (e) {
    return die(`${label} failed: ${(e as Error).message}`)
  }
}

/* ─────────────── Arguments ─────────────── */

interface Options {
  url: string | null
  slug: string | null
  name: string | null
  noTrim: boolean
  cuts: Span[]
}

function parseArgs(argv: string[]) {
  const opts: Options = { url: null, slug: null, name: null, noTrim: false, cuts: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--no-trim") opts.noTrim = true
    else if (a === "--slug") opts.slug = argv[++i]
    else if (a === "--name") opts.name = argv[++i]
    else if (a === "--cut") {
      const raw = argv[++i] ?? ""
      const range = parseRange(raw)
      if (!range) die(`Invalid --cut range: ${raw} (format a-b, seconds or mm:ss)`)
      opts.cuts.push(range)
    } else if (!a.startsWith("--") && !opts.url) opts.url = a
    else die(`Unrecognized argument: ${a}`)
  }
  if (!opts.url) die("Missing Apple Podcasts link\nUsage: node scripts/ingest.ts <url> [--slug x] [--name y]")
  return opts as Options & { url: string }
}

/* ─────────────── Helpers ─────────────── */

/** Truncate on a word boundary, matching the ~160 character style already in index.json. */
function truncate(text, max = DESCRIPTION_MAX) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const sp = cut.lastIndexOf(" ")
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()
}

function slugify(title) {
  return title
    .normalize("NFKD")
    .replace(/^\d+\s*[.、:，,]\s*/, "") // strip a leading episode number: "303. " / "243、"
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** Strip the leading episode number from the title, matching the slug (both early episodes were stripped by hand). */
const cleanTitle = t => t.replace(/^\d+\s*[.、:，,]\s*/, "").trim()

/* ─────────────── whisper ─────────────── */

function run(cmd, args, label) {
  log(`   $ ${cmd} ${args.slice(0, 6).join(" ")}${args.length > 6 ? " …" : ""}`)
  try {
    execFileSync(cmd, args, { stdio: ["ignore", "inherit", "inherit"] })
  } catch (e) {
    die(`${label} failed: ${(e as Error).message}`)
  }
}

function ensureModel() {
  mkdirSync(MODEL_DIR, { recursive: true })
  // Checking existence alone is fooled by a partial download — check the size
  if (existsSync(MODEL_PATH) && statSync(MODEL_PATH).size > MODEL_MIN_BYTES) return
  if (existsSync(MODEL_PATH)) {
    warn(
      `Model is only ${(statSync(MODEL_PATH).size / 1e6).toFixed(0)}MB; treating as a partial download and re-fetching`,
    )
    rmSync(MODEL_PATH)
  }
  log(`⬇  Downloading whisper model ${MODEL_NAME} (~1.6GB, first run only) …`)
  const script = join(tmpdir(), "download-ggml-model.sh")
  run(
    "curl",
    [
      "-fsSL",
      "https://raw.githubusercontent.com/ggml-org/whisper.cpp/master/models/download-ggml-model.sh",
      "-o",
      script,
    ],
    "download model script",
  )
  run("sh", [script, MODEL_NAME, MODEL_DIR], "download model")
  if (!existsSync(MODEL_PATH) || statSync(MODEL_PATH).size <= MODEL_MIN_BYTES) die("Model download is incomplete")
}

/** Transcribe a local file — must be the exact bytes that will be served, or the timeline won't match. */
function transcribeLocal(audioPath, workDir, prompt) {
  ensureModel()
  const wav = join(workDir, "audio.wav")

  log("🎛  ffmpeg → 16kHz mono wav …")
  run("ffmpeg", ["-y", "-loglevel", "error", "-i", audioPath, "-ar", "16000", "-ac", "1", wav], "ffmpeg")

  const decode = (offsetSeconds = 0) => {
    const outBase = join(workDir, offsetSeconds ? `out-${Math.round(offsetSeconds * 1000)}` : "out")
    log(`🗣  whisper (${MODEL_NAME}, -l en${offsetSeconds ? `, from ${offsetSeconds}s` : ""}) … this is the slow step`)
    run("whisper-cli", transcriptArgs({ model: MODEL_PATH, wav, prompt, outBase, offsetSeconds }), "whisper-cli")
    const vttPath = `${outBase}.vtt`
    if (!existsSync(vttPath)) die("whisper produced no vtt")
    return readFileSync(vttPath, "utf-8")
  }

  const rescued = rescueDecode({ vtt: decode(), decode })
  if (rescued.runaway)
    warn(
      `decode ran away and could not be rescued ${JSON.stringify({ ...rescued.runaway, restarts: rescued.restarts })}`,
    )
  else if (rescued.restarts.length) log(`▸ redecoded after a runaway ${JSON.stringify(rescued.restarts)}`)
  return rescued
}

/* ─────────────── Output ─────────────── */

const LIST_PATH = join(OUT_ROOT, "index.json")

const readListIndex = () => JSON.parse(readFileSync(LIST_PATH, "utf-8"))

function upsertListIndex(entry) {
  const list = readListIndex()
  if (list.some(e => e.slug === entry.slug)) die(`Slug "${entry.slug}" already exists in the list`)
  const id = nextEpisodeId(list, usedMaxId())
  /*
   * channelSlug is resolved against the list rather than derived from the publisher string alone.
   * Deriving it fresh every time is the same as keying on a display name: one rename and the channel
   * splits, back catalogue on one URL and everything new on another. See lib/channel.ts.
   *
   * The caller resolves it too, because the channel's artwork is fetched under that slug before the
   * entry is written. Recomputing here would let the two disagree if the list changed in between;
   * taking what the entry already carries means one resolution per ingest.
   */
  list.push({ id, ...entry, channelSlug: entry.channelSlug ?? channelSlugFor(entry.publisher, list) })
  writeFileSync(LIST_PATH, `${JSON.stringify(list, null, 2)}\n`)
  return id
}

/* ─────────────── main ─────────────── */

const opts = parseArgs(process.argv.slice(2))

const { showId, trackId } = await attempt("Parsing the link", () => parseAppleUrl(opts.url))
log(`▸ showId=${showId} trackId=${trackId}`)

const ingested = episodeInList(readListIndex(), trackId)
if (ingested)
  die(
    `This episode is already in the library as "${ingested.slug}". Ingesting it again would add a second copy ` +
      "under a new slug; work on the existing one with retrim.ts, align.ts, translate.ts or push-audio.ts.",
  )

const show = await attempt("Show lookup", () => lookupShow(showId))
log(`▸ show: ${show.collectionName} — ${show.feedUrl}`)

const ep = await attempt("Episode lookup", () => lookupEpisode(showId, trackId))
if (!ep) die(episodeOutOfWindow(trackId))
const episodeTitle = ep.trackName
log(`▸ episode: ${episodeTitle}`)

log("▸ fetching feed …")
const feedXml = await attempt("Fetching the feed", () => getText(show.feedUrl))
const item = findItem(feedXml, { guid: ep.episodeGuid, audioURL: ep.episodeUrl })
if (!item) die(episodeNotInFeed(trackId, ep.episodeGuid))

const info = extractFromItem(item)
if (!info.audioURL) die("The feed item has no <enclosure url>")

/*
 * The title comes from iTunes, never from the feed item.
 *
 * There used to be a `?? stripHtml(<title> from the item)` here, and it existed for the removed
 * title-matching fallback — the case where `ep` was null. That case now stops earlier, so the
 * fallback was guarding nothing and only made it look as though the feed were a second source.
 */
const slug = opts.slug ?? slugify(episodeTitle)
const name = opts.name ?? cleanTitle(episodeTitle)
if (!slug) die("Generated slug is empty; pass one with --slug")

const dir = join(OUT_ROOT, slug)
if (existsSync(dir))
  die(`Directory already exists: ${dir} (refusing to overwrite; use a different --slug or remove it first)`)

log(`▸ slug=${slug}`)

const work = join(tmpdir(), `voxbatim-ingest-${process.pid}`)
mkdirSync(work, { recursive: true })
let vtt
let mp3Path
let actualDuration
let finalDuration
let adCuts: Span[] = []
let listEntry
let sentences
let sentenceCount
let firstStart
let lastEnd
try {
  log(`▸ downloading delivered audio …  ${info.audioURL.slice(0, 80)}…`)
  const res = await fetch(info.audioURL, { redirect: "follow" })
  if (!res.ok) die(`Audio download failed with ${res.status}`)
  const delivered = join(work, "delivered.mp3")
  writeFileSync(delivered, Buffer.from(await res.arrayBuffer()))
  mp3Path = join(work, "audio.mp3")
  remuxAudio(delivered, mp3Path)
  actualDuration = ffprobeDuration(mp3Path)

  const feedDuration = ep?.trackTimeMillis ? ep.trackTimeMillis / 1000 : null
  const dai = feedDuration != null && Math.abs(actualDuration - feedDuration) > 2
  log(
    `   ${(statSync(mp3Path).size / 1e6).toFixed(1)}MB  measured ${actualDuration.toFixed(0)}s` +
      (feedDuration ? ` / feed declares ${feedDuration.toFixed(0)}s` : "") +
      (dai ? "  ← DAI ad insertion detected" : ""),
  )

  /*
   * Kept, because it is the one decoding input this script did not record. Without it a shipped
   * transcript cannot be re-derived: re-running with a reconstructed prompt moved 3.51% of the
   * words on `on-point-on-brand`, more than turning flash attention off does.
   */
  const whisperPromptUsed = whisperPrompt(`${show.collectionName}, ${show.artistName}`)
  const transcript = transcribeLocal(mp3Path, work, whisperPromptUsed)
  vtt = transcript.vtt

  // Under DAI, fetch the master separately: its timeline is untrustworthy, but its **text** is
  // exactly the reference needed to locate the ads
  let masterVtt: string | null = null
  if ((dai || opts.cuts.length) && info.transcript?.url && !opts.noTrim) {
    try {
      masterVtt = usableMaster(await getText(info.transcript.url))
      if (!masterVtt)
        warn(
          `The publisher transcript (${info.transcript.type}) holds no captions; ads cannot be located automatically`,
        )
    } catch (e) {
      warn(`Could not fetch the master VTT (${(e as Error).message}); ads cannot be located automatically`)
    }
  }

  const rawSentences = vttToSentences(vtt)
  if (!rawSentences.length) die("Sentence splitting produced nothing; check the transcript content")

  /* ── Ad ranges ── */
  let adFlags: boolean[] = []
  if (opts.cuts.length) {
    adCuts = clampCuts(
      [...opts.cuts].sort((a, b) => a[0] - b[0]),
      actualDuration,
    )
    adFlags = adFlagsFromCuts(parseVtt(vtt), adCuts)
    log(`▸ using ${adCuts.length} manual --cut range(s); automatic derivation and self-check skipped`)
  } else if (opts.noTrim) {
    log("▸ --no-trim: skipping ad trimming")
  } else if (!dai) {
    log("▸ no DAI detected; nothing to trim")
  } else if (!masterVtt) {
    warn(
      "DAI detected but no master VTT is available as a reference; skipping the trim. Handle it later with scripts/retrim.ts --cut",
    )
  } else {
    log("▸ moving each ad seam onto the audio …")
    const plan = planAdCuts({ audioPath: mp3Path, vtt, masterVtt, duration: actualDuration, modelPath: MODEL_PATH })
    for (const line of plan.aligned) log(`   ${line}`)
    for (const line of plan.unaligned) warn(line)
    const detectedCuts = plan.cuts
    const expected = actualDuration - feedDuration
    const gap = Math.abs(totalCutSeconds(detectedCuts) - expected)
    log(
      `▸ ad detection: ${detectedCuts.length} range(s), cut ${totalCutSeconds(detectedCuts).toFixed(2)}s / expected ${expected.toFixed(2)}s / delta ${gap.toFixed(2)}s`,
    )
    if (!detectedCuts.length) {
      warn("No ad ranges detected; skipping the trim")
    } else if (gap > CUT_TOLERANCE) {
      // Better to not trim than to write a half-correct result: wrong cut points break the
      // premise that clicking a sentence seeks accurately
      warn(
        `Self-check failed (delta ${gap.toFixed(2)}s > tolerance ${CUT_TOLERANCE}s); skipping the trim. Handle it later with scripts/retrim.ts --cut`,
      )
    } else {
      adCuts = detectedCuts
      adFlags = plan.isAd
      for (const [s, e] of adCuts) log(`   cut ${s.toFixed(2)}s → ${e.toFixed(2)}s  (${(e - s).toFixed(2)}s)`)
    }
  }

  // Declared above the try: the alignment check after it reads this, and a const here left that
  // reference undefined — the run then died after writing everything and before translating
  sentences = rawSentences
  if (adCuts.length) {
    const trimmed = cutSentences(parseVtt(vtt), adFlags, adCuts, masterVtt)
    for (const line of trimmed.warnings) warn(line)
    sentences = trimmed.sentences
    if (!sentences.length) die("No sentences left after cutting — are the ad ranges wrong?")
    log(`▸ captions: kept ${sentences.length} lines, dropped ${trimmed.dropped} ad lines`)
    if (masterVtt) {
      const seams = seamReport(checkSeams(trimmed.kept, adCuts, masterVtt))
      for (const line of seams.lines) {
        if (seams.ok) log(`▸ ${line}`)
        else warn(line)
      }
    }
  }

  const sourceImageURL = ep?.artworkUrl600 ?? show.artworkUrl600 ?? ""
  const released = new Date(ep?.releaseDate ?? item.match(/<pubDate>(.*?)<\/pubDate>/)?.[1] ?? Date.now())

  mkdirSync(dir, { recursive: true })

  /* Cover art: download it rather than hotlinking mzstatic at request time */
  const cover = await attempt("Cover art", () => fetchCover(sourceImageURL))
  writeFileSync(join(dir, "index.jpg"), cover.bytes)
  log(`▸ cover ${cover.bytes.length} bytes at ${COVER_SOURCE_SIZE}x${COVER_SOURCE_SIZE}`)

  /* Audio: write the trimmed file if trimmed, otherwise copy as-is */
  const outMp3 = join(dir, "index.mp3")
  if (adCuts.length) {
    const wanted = actualDuration - totalCutSeconds(adCuts)
    finalDuration = trimAudio(mp3Path, outMp3, keepRanges(adCuts, actualDuration))
    const drift = Math.abs(finalDuration - wanted)
    log(
      `▸ trimmed; measured ${finalDuration.toFixed(2)}s (expected ${wanted.toFixed(2)}s, frame-boundary drift ${drift.toFixed(3)}s)`,
    )
    if (drift > 1) die(`Measured duration is off by ${drift.toFixed(2)}s (> 1s); treating the trim as failed`)
  } else {
    copyFileSync(mp3Path, outMp3)
    finalDuration = actualDuration
  }
  const durationSeconds = Math.round(finalDuration)

  // source.vtt is always the raw transcript on the **untrimmed** timeline; adCuts converts both ways.
  // After a runaway it is whisper's output joined at each whisperRestarts point.
  writeFileSync(join(dir, "index.source.vtt"), vtt)
  writeCsv(join(dir, "index.csv"), sentences)
  writeFileSync(
    join(dir, "index.json"),
    `${JSON.stringify(
      {
        slug,
        name,
        url: opts.url,
        description: truncate(info.description),
        // Relative path — the cover is small and stays in the repository, served by Vercel as a static asset
        imageURL: `/podcast-folder/${slug}/index.jpg`,
        // Provenance only, never for playback: under DAI this URL delivers different bytes each time
        sourceAudioURL: info.audioURL,
        // Provenance only: the CDN render this cover was downloaded from
        sourceImageURL,
        durationSeconds,
        // The exact prompt whisper decoded under and, after a runaway, the seconds it restarted at:
        // together they re-derive this transcript
        whisperPrompt: whisperPromptUsed,
        ...(transcript.restarts.length ? { whisperRestarts: transcript.restarts.map(r => r.offset) } : {}),
        ...(adCuts.length
          ? {
              // Original delivered duration; this is what index.source.vtt corresponds to
              sourceDurationSeconds: Math.round(actualDuration),
              // Ranges cut from the **delivered** timeline. Bound to this download; invalid after re-downloading.
              adCuts: adCuts.map(([s, e]) => [Number(s.toFixed(3)), Number(e.toFixed(3))]),
            }
          : {}),
      },
      null,
      2,
    )}\n`,
  )

  listEntry = {
    slug,
    name,
    url: opts.url,
    description: truncate(info.description),
    imageURL: `/podcast-folder/${slug}/index.jpg`,
    date: `${released.getMonth() + 1}/${released.getDate()}/${released.getFullYear()}`,
    duration: `${Math.round(durationSeconds / 60)}m`,
    /*
     * The same measurement `duration` is rounded from, kept in seconds.
     *
     * The home page needs it for an episode nobody has played: those have no progress row, so the
     * stored duration is not available, and reading it back out of "37m" would be inventing precision
     * that was already thrown away — the same reason episode_progress stores its own copy.
     */
    durationSeconds,
    publisher: show.collectionName,
    channelSlug: channelSlugFor(show.collectionName, readListIndex()),
    channelHost: show.artistName ?? "",
  }

  /*
   * The channel's own artwork, which is not the same picture as this episode's.
   *
   * `sourceImageURL` above prefers `ep.artworkUrl600`, and a show that illustrates each episode
   * separately therefore gives the channel card that week's graphic — which is what "Think Fast Talk
   * Smart" rendered before this existed.
   *
   * **Not fatal.** A channel with no artwork borrows its newest episode's cover, exactly as every
   * channel did before, so a failed lookup leaves the episode fully ingested and the card merely
   * untreated. `fetch-channel-art.ts` repairs it without re-running any of this.
   */
  const { channelSlug } = listEntry
  if (existsSync(channelArtPath(channelSlug))) {
    listEntry.channelImageURL = channelArtURL(channelSlug)
  } else {
    try {
      const art = await fetchChannelArt(channelSlug, opts.url)
      listEntry.channelImageURL = art.imageURL
      log(`▸ channel art ${art.size} bytes at ${COVER_SOURCE_SIZE}x${COVER_SOURCE_SIZE} (${channelSlug})`)
    } catch (e) {
      warn(`channel art: ${(e as Error).message} — the card will borrow this episode's cover until you run`)
      warn(`  node scripts/fetch-channel-art.ts ${channelSlug}`)
    }
  }
  try {
    await refreshBlurs([listEntry])
  } catch (e) {
    warn(`cover placeholder: ${(e as Error).message} — the covers load without one until you run`)
    warn("  node scripts/cover-blurs.ts")
  }
  sentenceCount = sentences.length
  firstStart = sentences[0].startTime
  lastEnd = sentences.at(-1).endTime
} finally {
  rmSync(work, { recursive: true, force: true })
}

const id = upsertListIndex(listEntry)

log(`\n✓ ${dir}`)
log(
  `  index.mp3         ${(statSync(join(dir, "index.mp3")).size / 1e6).toFixed(1)}MB  ` +
    "(not uploaded yet; same bytes that were transcribed; local copy is gitignored)",
)
log(`  index.source.vtt  ${(vtt.length / 1024).toFixed(1)}KB  (untrimmed timeline)`)
log(`  index.csv         ${sentenceCount} lines  (${firstStart} → ${lastEnd})`)
log(`  index.json        durationSeconds=${Math.round(finalDuration)} (ffprobe measurement, not the feed declaration)`)
if (adCuts.length)
  log(`  adCuts            ${adCuts.length} range(s), ${totalCutSeconds(adCuts).toFixed(1)}s removed in total`)
log(`  list id=${id}`)

log(`\n▸ Not uploaded, translated or word-timed yet. Continue with:`)
log(`    node scripts/add-episode.ts ${slug}`)
