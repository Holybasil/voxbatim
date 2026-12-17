#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { checkRuleFiles } from "./lib/rule-size.mjs"

const usage = "usage: check-rule-size.mjs [<rules dir>]  (default claude-config/rules)"
const args = process.argv.slice(2)
if (args.length > 1 || args[0] === "-h" || args[0] === "--help") {
  console.error(usage)
  process.exit(2)
}

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const rulesDir = resolve(args[0] ?? join(root, "claude-config/rules"))
const display = path => {
  const rel = relative(root, path)
  return rel.startsWith("..") || isAbsolute(rel) ? path : rel
}

const files = readdirSync(rulesDir)
  .filter(name => name.endsWith(".md"))
  .map(name => join(rulesDir, name))
  .filter(path => statSync(path).isFile())
  .map(path => ({ name: display(path), text: readFileSync(path, "utf-8") }))

const srcEntry = rel => {
  const stat = statSync(join(root, "src", rel), { throwIfNoEntry: false })
  if (!stat) return null
  return stat.isDirectory() ? "dir" : "file"
}

const problems = checkRuleFiles(files, srcEntry)
if (problems.length === 0) process.exit(0)
console.error(`rule files over their limits (${problems.length}):`)
for (const problem of problems) console.error(`  ${problem}`)
process.exit(1)
