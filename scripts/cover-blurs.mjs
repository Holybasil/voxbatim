#!/usr/bin/env node

/**
 * Write each cover's 4×4 color grid into the list (`imageBlur`, `channelImageBlur`), which the site
 * draws as a blurred placeholder while the cover loads. Recomputes every row from the files in
 * `public/`, so it also repairs a grid left stale by a replaced cover.
 *
 *   node scripts/cover-blurs.mjs [--dry-run]
 */
import { readFileSync, writeFileSync } from "node:fs"

import { refreshBlurs } from "./lib/cover-blur.mjs"
import { LIST_PATH } from "./lib/episode-ids.mjs"

const dryRun = process.argv.includes("--dry-run")

const list = JSON.parse(readFileSync(LIST_PATH, "utf-8"))
const changed = await refreshBlurs(list)
if (changed && !dryRun) writeFileSync(LIST_PATH, `${JSON.stringify(list, null, 2)}\n`)
console.log(`${changed} of ${list.length} rows ${dryRun ? "would change" : "changed"}`)
