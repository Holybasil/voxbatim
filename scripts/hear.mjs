#!/usr/bin/env node

/**
 * What whisper hears in a stretch of an episode's audio, beside the caption lines over it.
 * Writes nothing; the clip goes to a temporary folder that is removed afterwards.
 *
 * Usage:
 *   node scripts/hear.mjs <slug> <from> <to>
 *
 * <from> and <to> are seconds of the episode as it plays (1195.9) or a clock time (19:55.9).
 */
import { existsSync } from "node:fs"
import { join } from "node:path"

import { hearWindow } from "./lib/ad-seams.mjs"
import { cliArgs } from "./lib/cli-args.mjs"
import { readCsv } from "./lib/csv.mjs"
import { timestampToSeconds } from "./lib/vtt-to-sentences.mjs"

const { positionals } = cliArgs(import.meta.url, {}, { allowPositionals: true })
const [slug, fromArg, toArg] = positionals

const seconds = value => {
  if (value === undefined) return NaN
  const parts = value.split(":").map(Number)
  return parts.reduce((total, part) => total * 60 + part, 0)
}

const fail = message => {
  console.error(`hear.mjs: ${message}`)
  process.exit(1)
}

const from = seconds(fromArg)
const to = seconds(toArg)
if (!slug || !Number.isFinite(from) || !Number.isFinite(to) || to <= from)
  fail("usage: node scripts/hear.mjs <slug> <from> <to>, with <to> after <from>")
if (to - from > 120) fail("hear at most 120 seconds at a time")

const dir = join("public/podcast-folder", slug)
const audio = join(dir, "index.mp3")
if (!existsSync(audio)) fail(`no ${audio}; node scripts/pull-audio.mjs ${slug} fetches it`)

const words = hearWindow(audio, [from, to])
console.log(`heard ${from.toFixed(1)}–${to.toFixed(1)}s: ${words.map(w => w.text).join(" ") || "(nothing)"}`)
readCsv(join(dir, "index.csv")).forEach((row, i) => {
  const start = timestampToSeconds(row.startTime)
  const end = timestampToSeconds(row.endTime)
  if (end > from && start < to) console.log(`line ${i + 1} ${start.toFixed(1)}–${end.toFixed(1)}s: ${row.text}`)
})
