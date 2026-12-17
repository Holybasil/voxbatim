#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import * as pagefind from "pagefind"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { captionRecords } from "./lib/caption-records.mjs"
import { readCsv } from "./lib/csv.mjs"

const root = process.cwd()
const folder = path.join(root, "public/podcast-folder")
const out = path.join(root, "public/pagefind")

const fail = message => {
  console.error(`build-caption-index.mjs: ${message}`)
  process.exit(1)
}

const readTranslations = slug => {
  const file = path.join(folder, slug, TRANSLATION_FILE)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")).translations : {}
}

const episodes = JSON.parse(fs.readFileSync(path.join(folder, "index.json"), "utf-8"))
const records = episodes.flatMap(({ slug }) => {
  try {
    return captionRecords(slug, readCsv(path.join(folder, slug, "index.csv")), readTranslations(slug))
  } catch (error) {
    fail(`${slug}: ${error.message}`)
  }
})

const { index, errors: createErrors } = await pagefind.createIndex({ forceLanguage: "en", maxFragments: 200 })
if (createErrors.length) fail(createErrors.join("; "))
for (const record of records) {
  const { errors } = await index.addCustomRecord(record)
  if (errors.length) fail(`${record.url}: ${errors.join("; ")}`)
}

fs.rmSync(out, { recursive: true, force: true })
const { errors: writeErrors } = await index.writeFiles({ outputPath: out })
if (writeErrors.length) fail(writeErrors.join("; "))
await pagefind.close()

const entry = JSON.parse(fs.readFileSync(path.join(out, "pagefind-entry.json"), "utf-8"))
const indexed = Object.values(entry.languages).reduce((sum, { page_count }) => sum + page_count, 0)
if (indexed !== records.length) fail(`indexed ${indexed} of ${records.length} caption lines`)

console.log(`build-caption-index.mjs: ${records.length} lines from ${episodes.length} episodes → public/pagefind`)
