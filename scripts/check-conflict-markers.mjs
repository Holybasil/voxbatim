#!/usr/bin/env node
import { spawnSync } from "node:child_process"

const usage = "usage: check-conflict-markers.mjs [--cached | <commit>]"
const args = process.argv.slice(2)
if (args.length > 1 || args[0] === "-h" || args[0] === "--help") {
  console.error(usage)
  process.exit(2)
}

const cached = args[0] === "--cached"
const commit = cached ? undefined : args[0]
const where = cached ? "the staged tree" : (commit ?? "the working tree")
const pattern = "^(<{7}|\\|{7}|={7}|>{7})( |$)"
const grep = spawnSync(
  "git",
  ["grep", "-I", "-n", ...(cached ? ["--cached"] : []), "-E", pattern, ...(commit ? [commit] : [])],
  { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
)

if (grep.status === 1) process.exit(0)
if (grep.status !== 0) {
  console.error(grep.stderr || `git grep exited ${grep.status}`)
  process.exit(2)
}

console.error(`conflict markers left in ${where}:`)
for (const line of grep.stdout.trimEnd().split("\n"))
  console.error(`  ${line.length > 160 ? `${line.slice(0, 160)}…` : line}`)
process.exit(1)
