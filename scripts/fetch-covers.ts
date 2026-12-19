#!/usr/bin/env node

/**
 * Download cover art for **already-ingested** episodes into public/podcast-folder/<slug>/index.jpg.
 *
 * Usage:
 *   node scripts/fetch-covers.ts [slug…] [--force] [--dry-run]
 *
 * - Backfilling by re-running ingest is forbidden: it re-downloads the audio, and adCuts are bound
 *   to one specific download. This touches nothing but the cover, so it is safe to re-run.
 * - The provenance URL is read from each episode's index.json (`sourceImageURL`, or the legacy
 *   `imageURL`) and rewritten to the size the UI actually renders. See lib/cover-art.ts.
 * - Existing covers are left alone unless --force, so a re-run after adding one episode does not
 *   re-download the rest.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { cliArgs } from "./lib/cli-args.ts"
import { COVER_SOURCE_SIZE, fetchCover } from "./lib/cover-art.ts"
import { refreshBlurs } from "./lib/cover-blur.ts"
import { LIST_PATH } from "./lib/episode-ids.ts"

const OUT_ROOT = "public/podcast-folder"

const log = (...a) => console.log(...a)
const warn = (...a) => console.warn("!", ...a)

const {
  values: { force = false, "dry-run": dryRun = false },
  positionals: wanted,
} = cliArgs(import.meta.url, { force: { type: "boolean" }, "dry-run": { type: "boolean" } }, { allowPositionals: true })

const slugs = wanted.length
  ? wanted
  : readdirSync(OUT_ROOT, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name)
      .sort()

if (!slugs.length) {
  console.error(`No episodes found under ${OUT_ROOT}`)
  process.exit(1)
}

let written = 0
let skipped = 0
let failed = 0

for (const slug of slugs) {
  const dir = join(OUT_ROOT, slug)
  const metaPath = join(dir, "index.json")
  if (!existsSync(metaPath)) {
    warn(`${slug}: no index.json, skipping`)
    failed++
    continue
  }

  const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
  const source = meta.sourceImageURL ?? meta.imageURL
  const dest = join(dir, "index.jpg")

  if (existsSync(dest) && !force) {
    log(`▸ ${slug}: index.jpg already present, skipping (--force to replace)`)
    skipped++
    continue
  }

  if (!source) {
    warn(`${slug}: no sourceImageURL/imageURL in index.json, cannot fetch`)
    failed++
    continue
  }

  try {
    const { bytes, url } = await fetchCover(source, COVER_SOURCE_SIZE)
    if (dryRun) {
      log(`▸ ${slug}: would write ${bytes.length} bytes from ${url}`)
    } else {
      writeFileSync(dest, bytes)
      log(`▸ ${slug}: wrote index.jpg (${bytes.length} bytes) at ${COVER_SOURCE_SIZE}x${COVER_SOURCE_SIZE}`)
    }
    written++
  } catch (err) {
    warn(`${slug}: ${(err as Error).message}`)
    failed++
  }
}

log(`\n${dryRun ? "would write" : "wrote"} ${written}, skipped ${skipped}, failed ${failed}`)
if (written && !dryRun) {
  const list = JSON.parse(readFileSync(LIST_PATH, "utf-8"))
  if (await refreshBlurs(list)) writeFileSync(LIST_PATH, `${JSON.stringify(list, null, 2)}\n`)
}
if (failed) process.exit(1)
