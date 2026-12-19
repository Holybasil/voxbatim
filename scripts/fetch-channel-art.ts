#!/usr/bin/env node

/**
 * Backfill each channel's own artwork into public/channel-art/<channelSlug>.jpg.
 *
 * A channel had no picture of its own: `groupByChannel` borrowed its newest episode's cover, which
 * is right only while a show puts its main artwork on every episode. "Think Fast Talk Smart" does
 * not, so its card rendered that week's episode illustration.
 *
 * **Separate from fetch-covers.ts because it needs the network for a different reason.** That
 * script re-downloads from a URL the episode already stored; a channel's artwork was never stored
 * anywhere, so this has to ask iTunes for the show.
 *
 * `ingest.ts` does the same thing for a channel it has not seen before, so this is for episodes
 * that predate the field — and for repairing one, with --force.
 *
 *   node scripts/fetch-channel-art.ts [channelSlug...] [--force] [--dry-run]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { channelArtPath, channelArtURL, fetchChannelArt, lookupChannelHost } from "./lib/channel-art.ts"
import { cliArgs } from "./lib/cli-args.ts"
import { refreshBlurs } from "./lib/cover-blur.ts"

const OUT_ROOT = "public/podcast-folder"
const LIST_PATH = join(OUT_ROOT, "index.json")

const log = (...a) => console.log(...a)
const warn = (...a) => console.warn("!", ...a)

const {
  values: { force = false, "dry-run": dryRun = false },
  positionals: wanted,
} = cliArgs(import.meta.url, { force: { type: "boolean" }, "dry-run": { type: "boolean" } }, { allowPositionals: true })

const list = JSON.parse(readFileSync(LIST_PATH, "utf-8"))

/** channelSlug → its entries, so one lookup serves every episode of a show. */
const channels = new Map()
for (const entry of list) {
  if (!entry.channelSlug) {
    warn(`${entry.slug}: no channelSlug, skipping`)
    continue
  }
  if (!channels.has(entry.channelSlug)) channels.set(entry.channelSlug, [])
  channels.get(entry.channelSlug).push(entry)
}

for (const slug of wanted) if (!channels.has(slug)) warn(`unknown channel: ${slug}`)
const targets = wanted.length ? wanted.filter(slug => channels.has(slug)) : [...channels.keys()]
if (!targets.length) {
  warn("nothing to do")
  process.exit(0)
}

let changed = false

for (const channelSlug of targets) {
  const entries = channels.get(channelSlug)
  const imageURL = channelArtURL(channelSlug)

  /*
   * Done means both halves: the file exists *and* every episode points at it. A previous run that
   * wrote the image and failed before the list is exactly the state a file check alone calls done.
   */
  const pointed = entries.every(entry => entry.channelImageURL === imageURL)
  const hosted = entries.every(entry => typeof entry.channelHost === "string")
  const artDone = existsSync(channelArtPath(channelSlug)) && pointed && !force
  if (artDone && hosted) {
    log(`▸ ${channelSlug}: already has artwork and host, skipping (--force to replace)`)
    continue
  }

  const source = entries.find(entry => entry.url)?.url
  if (!source) {
    warn(`${channelSlug}: no episode carries an Apple URL, cannot look the show up`)
    continue
  }

  if (dryRun) {
    log(`▸ ${channelSlug}: would ${artDone ? "write the host of" : "fetch artwork for"} ${entries.length} episode(s)`)
    continue
  }

  if (artDone) {
    try {
      const host = await lookupChannelHost(source)
      log(`▸ ${channelSlug}: host "${host}"`)
      for (const entry of entries) entry.channelHost = host
      changed = true
    } catch (error) {
      warn(`${channelSlug}: ${(error as Error).message}`)
    }
    continue
  }

  try {
    const art = await fetchChannelArt(channelSlug, source)
    log(`▸ ${channelSlug}: ${art.collectionName} — wrote ${art.size} bytes`)
    // Only after the bytes land: a failed fetch leaves the channel borrowing an episode cover
    // rather than pointing at a file that does not exist.
    for (const entry of entries) {
      entry.channelImageURL = art.imageURL
      entry.channelHost = art.host
    }
    changed = true
  } catch (error) {
    warn(`${channelSlug}: ${(error as Error).message}`)
  }
}

if (changed) {
  await refreshBlurs(list)
  writeFileSync(LIST_PATH, `${JSON.stringify(list, null, 2)}\n`)
  log(`\n✓ ${LIST_PATH} updated`)
} else {
  log("\n✓ nothing to write")
}
