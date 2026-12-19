#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { chmodSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { signTestSession, testStorageState } from "./lib/test-session.ts"

const USAGE =
  "usage: node --env-file=.env.local scripts/test-sign-in.ts <storage-state.json outside the repo> [--hours N]"

const fail = message => {
  console.error(message)
  process.exit(1)
}

const args = process.argv.slice(2)
const hoursAt = args.indexOf("--hours")
const hours = hoursAt >= 0 ? Number(args.splice(hoursAt, 2)[1]) : 1
const [out] = args
if (!out || args.length !== 1) fail(USAGE)
if (!(hours > 0 && hours <= 24)) fail("--hours must be above 0 and at most 24")

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const mainCheckout = resolve(
  repo,
  execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: repo, encoding: "utf8" }).trim(),
  "..",
)
const target = resolve(out)
const inside = relative(mainCheckout, target)
if (!inside.startsWith("..") && !isAbsolute(inside))
  fail("refusing to write a signed-in cookie inside the repo or a worktree; give a scratchpad path")

let identity
try {
  identity = JSON.parse(readFileSync(resolve(repo, ".dev-lan-account.json"), "utf8"))
} catch {
  fail("no .dev-lan-account.json: sign in with Google once on the dev server (localhost:3001)")
}

const allowed = (process.env.AUTH_ALLOWED_EMAILS ?? "").split(",").map(e => e.trim().toLowerCase())
if (!allowed.includes(String(identity.email).trim().toLowerCase()))
  fail("the dev account is not in AUTH_ALLOWED_EMAILS")

const expiresAt = Date.now() + Math.round(hours * 3_600_000)
let token
try {
  token = signTestSession(process.env.AUTH_SECRET ?? "", identity, expiresAt)
} catch (error) {
  fail((error as Error).message)
}

writeFileSync(target, JSON.stringify(testStorageState(token, expiresAt)), { mode: 0o600 })
chmodSync(target, 0o600)
console.log(`${target}: signed in as the dev account until ${new Date(expiresAt).toISOString()}`)
