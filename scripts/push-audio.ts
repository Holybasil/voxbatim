#!/usr/bin/env node

/**
 * Upload episode audio to R2 and point `audioURL` at it.
 *
 * Usage:
 *   node scripts/push-audio.ts [slug…] [--all] [--force] [--dry-run]
 *
 * The mirror of pull-audio.ts, and the answer to three separate situations:
 *
 * - **A new episode's one upload.** ingest.ts uploads nothing; add-episode.ts calls this once the
 *   edge trim has settled the bytes, and it is the only thing that writes `audioURL`.
 * - **Migrating an episode that predates R2.** Uploads the local file and rewrites `audioURL` from the
 *   old `/podcast-folder/<slug>/index.mp3` relative path to the absolute one.
 * - **A local file that R2 does not have yet**, which is what a trim produces if its upload failed.
 *
 * The object's key is named after the bytes (`audioKey`), so an upload never replaces audio another
 * page may be playing. Refuses to move `audioURL` off audio R2 holds onto different local bytes
 * without `--force`. That guard is deliberately not in `uploadAudio` itself: align.ts and retrim.ts
 * replace audio on purpose. Here it catches the real mistake — pointing the episode at a stale local
 * copy instead of audio that was already re-aligned.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

import {
  audioKeyFor,
  currentKey,
  etagMatches,
  headObject,
  publicUrl,
  r2Config,
  setAudioURL,
  uploadAudio,
} from "./lib/r2.ts"

const OUT_ROOT = "public/podcast-folder"

const log = (...a) => console.log(...a)
const warn = (...a) => console.warn("⚠ ", ...a)
const die: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

function parseArgs(argv: string[]) {
  const opts = { slugs: [] as string[], all: false, force: false, dryRun: false }
  for (const a of argv) {
    if (a === "--all") opts.all = true
    else if (a === "--force") opts.force = true
    else if (a === "--dry-run") opts.dryRun = true
    else if (a.startsWith("--")) die(`Unrecognized argument: ${a}`)
    else opts.slugs.push(a)
  }
  if (!opts.slugs.length && !opts.all)
    die("Missing slug\nUsage: node scripts/push-audio.ts [slug…] [--all] [--force] [--dry-run]")
  return opts
}

const opts = parseArgs(process.argv.slice(2))

let publicBase
try {
  ;({ publicBase } = r2Config())
} catch (e) {
  die((e as Error).message)
}

let slugs = opts.slugs
if (opts.all) {
  const listPath = join(OUT_ROOT, "index.json")
  if (!existsSync(listPath)) die(`Missing ${listPath}`)
  const listed = (JSON.parse(readFileSync(listPath, "utf-8")) as { slug: string }[]).map(e => e.slug)
  slugs = [...new Set([...slugs, ...listed])]
}

let uploaded = 0
let inSync = 0
let failed = 0

for (const slug of slugs) {
  const dir = join(OUT_ROOT, slug)
  const mp3Path = join(dir, "index.mp3")
  const metaPath = join(dir, "index.json")

  if (!existsSync(mp3Path)) {
    warn(`${slug}: no local ${mp3Path}. If R2 has it, this is a pull: node scripts/pull-audio.ts ${slug}`)
    failed++
    continue
  }

  const local = readFileSync(mp3Path)
  const localSize = local.length
  const key = audioKeyFor(slug, mp3Path)
  const url = publicUrl(key, publicBase)
  const playing = currentKey(dir)

  const sameAsLocal = obj => Boolean(obj) && (etagMatches(obj.etag, local) ?? obj.size === localSize)

  let remote, current
  try {
    current = playing ? await headObject(playing) : null
    remote = sameAsLocal(current) || (current && !opts.force) ? null : await headObject(key)
  } catch (e) {
    warn(`${slug}: ${(e as Error).message}`)
    failed++
    continue
  }

  if (sameAsLocal(current)) {
    log(`   ${slug}  already in R2 at audioURL, identical bytes`)
    inSync++
    continue
  }

  if (current && !opts.force) {
    warn(
      `${slug}: audioURL names different audio in R2 (${(current.size / 1e6).toFixed(1)}MB vs local ` +
        `${(localSize / 1e6).toFixed(1)}MB).\n` +
        "   If that one is a trim you do not have locally, pushing would undo it and leave the\n" +
        "   captions describing audio that is no longer played. Check first, then pass --force.",
    )
    failed++
    continue
  }

  /* Same bytes already up there: skip the transfer, but still make index.json agree. */
  const identical = sameAsLocal(remote)

  if (opts.dryRun) {
    const action = identical ? "leave R2 as-is" : `upload ${(localSize / 1e6).toFixed(1)}MB`
    log(`   ${slug}  would ${action}; audioURL → ${url}`)
    if (identical) inSync++
    else uploaded++
    continue
  }

  if (!identical) {
    try {
      const res = await uploadAudio(mp3Path, key)
      log(`✓  ${slug}  ${(res.bytes / 1e6).toFixed(1)}MB → ${res.url}  (etag ${res.etag.slice(0, 8)}…)`)
      uploaded++
    } catch (e) {
      warn(`${slug}: ${(e as Error).message}`)
      failed++
      continue
    }
  } else {
    log(`   ${slug}  already in R2, identical bytes`)
    inSync++
  }

  /*
   * audioURL last, and only after the object is verified present. Written first, a failed upload
   * would leave an episode whose metadata says "playable" and whose audio 404s — which looks like a
   * CDN problem rather than an unfinished migration.
   */
  if (existsSync(metaPath)) {
    const before = JSON.parse(readFileSync(metaPath, "utf-8")).audioURL ?? "(absent)"
    if (setAudioURL(dir, url)) log(`   ${slug}  audioURL ${before} → ${url}`)
  } else {
    warn(`${slug}: uploaded, but ${metaPath} is missing so audioURL was not set`)
  }
}

log(`\n${uploaded} uploaded, ${inSync} already in sync, ${failed} failed`)
if (failed) process.exit(1)
