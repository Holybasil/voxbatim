#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"

import { carriesCrashSwitch, episodePageProblems, listPayloadProblems, pageTitleProblem } from "./lib/build-checks.ts"

const walk = dir =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })

export const crashSwitchFiles = staticsDir =>
  walk(staticsDir).filter(file => file.endsWith(".js") && carriesCrashSwitch(fs.readFileSync(file, "utf-8")))

const main = () => {
  if (process.env.VERCEL) {
    console.log("check-build.ts: skipped on Vercel, whose build writes no prerendered HTML under .next/server/app")
    process.exit(0)
  }

  const root = process.cwd()
  const app = path.join(root, ".next/server/app")
  const statics = path.join(root, ".next/static")

  if (!fs.existsSync(app) || !fs.existsSync(statics)) {
    console.error("check-build.ts: no .next build here; run next build first")
    process.exit(2)
  }

  const problems: string[] = []
  const report = (file, found) => {
    for (const problem of found) problems.push(`${path.relative(root, file)}: ${problem}`)
  }

  const episodes = JSON.parse(fs.readFileSync(path.join(root, "public/podcast-folder/index.json"), "utf-8"))
  for (const { slug, name } of episodes) {
    const file = path.join(app, "podcasts", `${slug}.html`)
    if (!fs.existsSync(file)) {
      problems.push(`${path.relative(root, file)}: missing`)
      continue
    }
    report(file, episodePageProblems(fs.readFileSync(file, "utf-8"), name))
  }

  const pageFiles = walk(app).filter(file => {
    const relative = path.relative(app, file)
    return !relative.startsWith("api/") && !relative.startsWith("podcasts/")
  })

  for (const file of pageFiles) {
    if (file.endsWith(".html") && path.basename(file) !== "_global-error.html") {
      const problem = pageTitleProblem(fs.readFileSync(file, "utf-8"))
      if (problem) report(file, [problem])
    }
    if (file.endsWith(".html") || file.endsWith(".rsc"))
      report(file, listPayloadProblems(fs.readFileSync(file, "utf-8")))
  }

  for (const file of crashSwitchFiles(statics)) report(file, ["ships the development crash switch"])

  if (problems.length) {
    console.error(`check-build.ts: ${problems.length} problem${problems.length === 1 ? "" : "s"} in the build:`)
    for (const problem of problems) console.error(`  ${problem}`)
    process.exit(1)
  }

  console.log(`check-build.ts: ${episodes.length} episode pages and ${pageFiles.length} other page files pass`)
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) main()
