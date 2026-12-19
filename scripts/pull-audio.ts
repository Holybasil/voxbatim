#!/usr/bin/env node

/**
 * Fetch the audio an episode's `audioURL` names from R2 into `public/podcast-folder/<slug>/index.mp3`.
 *
 * Usage:
 *   node scripts/pull-audio.ts [slug…] [--all] [--force] [--dry-run]
 *
 * Audio is no longer committed — the mp3 on disk is gitignored and R2 holds the copy of record. That
 * makes this script two things at once:
 *
 * - **After a fresh clone**, the way to get a working checkout. Nothing on the reading path needs it
 *   (`audioURL` is absolute and the browser goes straight to R2), but align.ts and retrim.ts both
 *   read the local file, so neither can run without it.
 * - **The rollback path.** align.ts and retrim.ts overwrite index.mp3 in place. They refuse to do so
 *   unless R2 already holds the same bytes at `audioURL`, and upload the result to a new key. So the
 *   way back is `git checkout` of the episode's files, which puts `audioURL` back on the old key, then
 *   `--force` here.
 *
 * Refuses to overwrite an existing local file without `--force`, because the local copy is sometimes
 * the *newer* one: a trim that succeeded locally and failed to upload leaves R2 a version behind, and
 * silently pulling would discard the trim and leave captions describing audio that no longer exists.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { currentKey, downloadObject, etagMatches, expectedEtag, headObject } from "./lib/r2.ts"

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
    die("Missing slug\nUsage: node scripts/pull-audio.ts [slug…] [--all] [--force] [--dry-run]")
  return opts
}

const opts = parseArgs(process.argv.slice(2))

/* --all reads the episode list rather than the directory: an episode is what the list says it is. */
let slugs = opts.slugs
if (opts.all) {
  const listPath = join(OUT_ROOT, "index.json")
  if (!existsSync(listPath)) die(`Missing ${listPath}`)
  const listed = (JSON.parse(readFileSync(listPath, "utf-8")) as { slug: string }[]).map(e => e.slug)
  slugs = [...new Set([...slugs, ...listed])]
}

let pulled = 0
let skipped = 0
let failed = 0

for (const slug of slugs) {
  const dir = join(OUT_ROOT, slug)
  const mp3Path = join(dir, "index.mp3")
  let key, remote
  try {
    key = currentKey(dir)
    if (!key) {
      warn(`${slug}: its index.json has no audioURL into R2 — nothing to pull`)
      failed++
      continue
    }
    remote = await headObject(key)
  } catch (e) {
    warn(`${slug}: ${(e as Error).message}`)
    failed++
    continue
  }

  if (!remote) {
    warn(`${slug}: ${key} is not in R2 — nothing to pull`)
    failed++
    continue
  }

  if (existsSync(mp3Path)) {
    const local = statSync(mp3Path)
    if (!opts.force) {
      const same = local.size === remote.size
      log(
        `   ${slug}  already present (${(local.size / 1e6).toFixed(1)}MB)` +
          `${same ? "" : `, and R2 has ${(remote.size / 1e6).toFixed(1)}MB — they differ`}`,
      )
      if (!same)
        warn(
          `${slug}: local and R2 differ. The local file may be a trim that never uploaded; ` +
            "check before passing --force, which discards it.",
        )
      skipped++
      continue
    }
  }

  if (opts.dryRun) {
    log(`   ${slug}  would pull ${(remote.size / 1e6).toFixed(1)}MB → ${mp3Path}`)
    pulled++
    continue
  }

  let bytes
  try {
    bytes = await downloadObject(key)
  } catch (e) {
    warn(`${slug}: ${(e as Error).message}`)
    failed++
    continue
  }

  /*
   * Verify before writing, not after. A truncated download that lands on disk looks like a valid
   * short episode: it plays, and the captions simply run past the end of the audio.
   */
  if (bytes.length !== remote.size) {
    warn(`${slug}: downloaded ${bytes.length} bytes but HEAD said ${remote.size} — not writing`)
    failed++
    continue
  }
  const match = etagMatches(remote.etag, bytes)
  if (match === false) {
    warn(`${slug}: checksum mismatch (got ${expectedEtag(bytes)}, expected ${remote.etag}) — not writing`)
    failed++
    continue
  }

  mkdirSync(dir, { recursive: true })
  writeFileSync(mp3Path, bytes)
  log(`✓  ${slug}  ${(bytes.length / 1e6).toFixed(1)}MB → ${mp3Path}${match ? "  (etag verified)" : ""}`)
  pulled++
}

log(`\n${pulled} pulled, ${skipped} already present, ${failed} failed`)
if (failed) process.exit(1)
