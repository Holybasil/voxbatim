#!/usr/bin/env node

/**
 * Usage:
 *   node scripts/routine/hold-night.ts <slug> [--dry-run]
 *   node scripts/routine/hold-night.ts <slug> --release [--dry-run]
 *   node scripts/routine/hold-night.ts <slug> --park [--dry-run]
 *   node scripts/routine/hold-night.ts <slug> --unpark [--dry-run]
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { usedMaxId } from "../lib/episode-ids.ts"
import {
  LIST_INDEX,
  holdBranch,
  holdRefusals,
  parkRefusals,
  parkedBranch,
  parkedListChange,
  releaseStrays,
  releasedList,
} from "../lib/night-push.ts"

const args = process.argv.slice(2)
const slug = args.find(a => !a.startsWith("--"))
const dryRun = args.includes("--dry-run")
const release = args.includes("--release")
const park = args.includes("--park")
const unpark = args.includes("--unpark")
const fail: (msg: string) => never = msg => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}
if (!slug) fail("Usage: node scripts/routine/hold-night.ts <slug> [--release | --park | --unpark] [--dry-run]")
if ([release, park, unpark].filter(Boolean).length > 1) fail("use only one of --release, --park and --unpark")

const run = (...a) => spawnSync("git", a, { encoding: "utf-8" })
const git = (...a) => {
  const r = run(...a)
  if (r.error || r.status !== 0) fail(`git ${a.join(" ")}\n${(r.stderr || r.stdout || r.error?.message || "").trim()}`)
  return r.stdout.trim()
}

const statePath = join("routine/runs", slug, "state.json")
if (!existsSync(statePath)) fail(`No run for ${slug} at ${statePath}`)
const state = JSON.parse(readFileSync(statePath, "utf-8"))
const saveState = () => writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`)
const branchName = holdBranch(slug)
const branchRef = `refs/heads/${branchName}`
const holdExists = run("rev-parse", "--verify", "--quiet", branchRef).status === 0
const branch = git("rev-parse", "--abbrev-ref", "HEAD")
const episodeDir = `public/podcast-folder/${slug}`

function rebuild(base) {
  const files = git("diff", "--name-only", base, branchRef).split("\n").filter(Boolean)
  const strays = releaseStrays(slug, files)
  if (strays.length)
    fail(`${branchName} also changes files outside this episode; nothing released: ${strays.join(", ")}`)
  const dirty = git("status", "--porcelain", "--", LIST_INDEX, episodeDir, "public/channel-art")
  if (dirty) fail(`these files have uncommitted changes on main; nothing released:\n${dirty}`)
  const planned = releasedList(
    JSON.parse(readFileSync(LIST_INDEX, "utf-8")),
    JSON.parse(git("show", `${branchRef}:${LIST_INDEX}`)),
    slug,
    usedMaxId(),
  )
  if (planned.problem) fail(planned.problem)
  const message = git("log", "-1", "--format=%B", git("rev-list", "--reverse", `${base}..${branchRef}`).split("\n")[0])
  if (dryRun) {
    console.log(
      `main has moved; would rebuild it as one commit: ${message.split("\n")[0]}, id ${planned.list.at(-1).id} (--dry-run, nothing changed)`,
    )
    process.exit(0)
  }
  const checkout = [episodeDir, ...files.filter(f => f.startsWith("public/channel-art/"))]
  git("checkout", branchRef, "--", ...checkout)
  writeFileSync(LIST_INDEX, `${JSON.stringify(planned.list, null, 2)}\n`)
  git("add", "--", LIST_INDEX, ...checkout)
  const commit = run("commit", "-m", message, "--", LIST_INDEX, ...checkout)
  if (commit.status !== 0) {
    git("reset", "--quiet", "HEAD", "--", LIST_INDEX, ...checkout)
    git("checkout", "HEAD", "--", LIST_INDEX)
    for (const f of git("ls-tree", "-r", "--name-only", branchRef, "--", ...checkout)
      .split("\n")
      .filter(Boolean))
      if (run("cat-file", "-e", `HEAD:${f}`).status !== 0) rmSync(f, { force: true })
    fail(`the commit failed, main is unchanged: ${(commit.stderr || commit.stdout).trim()}`)
  }
  return git("rev-parse", "--short", "HEAD")
}

const lines = out => out.split("\n").filter(Boolean)
const differingFrom = (ref, files) => files.filter(f => git("hash-object", "--", f) !== git("rev-parse", `${ref}:${f}`))

if (park) {
  const parkedName = parkedBranch(slug)
  const files = lines(git("ls-files", "--others", "--exclude-standard", "--", episodeDir))
  const refusals = parkRefusals({
    slug,
    branch,
    committed: run("cat-file", "-e", `HEAD:${episodeDir}/index.csv`).status === 0,
    held: state.data?.held ?? null,
    parkedExists: run("rev-parse", "--verify", "--quiet", `refs/heads/${parkedName}`).status === 0,
    files,
  })
  if (refusals.length) {
    console.log(`not parked:\n${refusals.map(r => `- ${r}`).join("\n")}`)
    process.exit(2)
  }
  const change = parkedListChange(
    JSON.parse(git("show", `HEAD:${LIST_INDEX}`)),
    JSON.parse(readFileSync(LIST_INDEX, "utf-8")),
    slug,
  )
  if (change.problem) fail(`not parked: ${change.problem}`)
  const art = change.entry?.channelImageURL ? `public${change.entry.channelImageURL}` : null
  const newArt = art && existsSync(art) && run("ls-files", "--error-unmatch", "--", art).status !== 0 ? [art] : []
  const parked = [...files, ...newArt, ...(change.entry ? [LIST_INDEX] : [])]
  if (dryRun) {
    console.log(`would park: ${parked.join(", ")} → ${parkedName} (--dry-run, nothing changed)`)
    process.exit(0)
  }

  const index = join(tmpdir(), `park-${slug}-${process.pid}.index`)
  const env = { ...process.env, GIT_INDEX_FILE: index }
  const inIndex = (...a) => {
    const r = spawnSync("git", a, { encoding: "utf-8", env })
    if (r.error || r.status !== 0) {
      rmSync(index, { force: true })
      fail(`git ${a.join(" ")}\n${(r.stderr || r.stdout || r.error?.message || "").trim()}`)
    }
    return r.stdout.trim()
  }
  inIndex("read-tree", "HEAD")
  inIndex("add", "--", ...parked)
  const tree = inIndex("write-tree")
  rmSync(index, { force: true })
  const name = change.entry?.name ?? slug
  const message =
    `chore(content): park unfinished ${name} off main\n\n` +
    `add-episode.ts stopped before its commit. Not an episode to release or push; bring it back\n` +
    `with node scripts/routine/hold-night.ts ${slug} --unpark and resume there.`
  const made = run("commit-tree", tree, "-p", "HEAD", "-m", message)
  if (made.status !== 0) fail(`the commit failed, main is unchanged: ${(made.stderr || made.stdout).trim()}`)
  const commit = made.stdout.trim()
  const differ = differingFrom(commit, parked)
  if (differ.length) fail(`the committed files differ from the working tree, main is unchanged: ${differ.join(", ")}`)
  git("branch", parkedName, commit)
  git("clean", "-f", "--quiet", "--", ...files, ...newArt)
  if (change.entry) git("restore", "--source=HEAD", "--worktree", "--", LIST_INDEX)
  state.data.parked = parkedName
  saveState()
  console.log(
    `parked: ${parked.length} files → ${parkedName} (${commit.slice(0, 7)}), main's working tree is clean. ` +
      `Files git ignores (index.mp3 and others) stay in ${episodeDir}; do not delete them`,
  )
  process.exit(0)
}

if (unpark) {
  const parkedName = parkedBranch(slug)
  const ref = `refs/heads/${parkedName}`
  if (branch !== "main") fail(`on branch ${branch}, not main`)
  if (run("rev-parse", "--verify", "--quiet", ref).status !== 0) fail(`branch ${parkedName} does not exist`)
  const files = lines(git("diff", "--name-only", git("merge-base", "HEAD", ref), ref))
  const strays = releaseStrays(slug, files)
  if (strays.length)
    fail(`${parkedName} also changes files outside this episode; nothing brought back: ${strays.join(", ")}`)
  const restore = files.filter(f => f !== LIST_INDEX)
  const dirty = git("status", "--porcelain", "--", LIST_INDEX, episodeDir, ...restore)
  if (dirty) fail(`these files have uncommitted changes on main; nothing brought back:\n${dirty}`)
  const planned = files.includes(LIST_INDEX)
    ? releasedList(
        JSON.parse(readFileSync(LIST_INDEX, "utf-8")),
        JSON.parse(git("show", `${ref}:${LIST_INDEX}`)),
        slug,
        usedMaxId(),
      )
    : null
  if (planned?.problem) fail(`nothing brought back: ${planned.problem}`)
  const row = planned ? `, list row id ${planned.list.at(-1).id}` : ""
  if (dryRun) {
    console.log(`would bring back: ${restore.length} files${row} (--dry-run, nothing changed)`)
    process.exit(0)
  }
  git("checkout", ref, "--", ...restore)
  git("reset", "--quiet", "HEAD", "--", ...restore)
  if (planned) writeFileSync(LIST_INDEX, `${JSON.stringify(planned.list, null, 2)}\n`)
  const differ = differingFrom(ref, restore)
  if (differ.length) fail(`the files brought back differ from ${parkedName}; the branch is kept: ${differ.join(", ")}`)
  git("branch", "-D", parkedName)
  delete state.data.parked
  saveState()
  console.log(
    `back on main: ${restore.length} files${row}, not committed; deleted ${parkedName}. ` +
      `Now resume with node scripts/add-episode.ts ${slug}`,
  )
  process.exit(0)
}

if (release) {
  if (branch !== "main") fail(`on branch ${branch}, not main`)
  if (!state.data?.held) fail("this episode is not held")
  if (!holdExists) fail(`branch ${branchName} does not exist`)
  const base = git("merge-base", "HEAD", branchRef)
  const picks = git("rev-list", "--reverse", `${base}..${branchRef}`).split("\n").filter(Boolean)
  if (!picks.length) fail(`${branchName} has no commit that main lacks`)
  const listed = picks.map(h => git("log", "-1", "--format=%h %s", h)).join("; ")
  const head = git("rev-parse", "HEAD")
  if (base === head) {
    if (dryRun) {
      console.log(`main has not moved; would fast-forward: ${listed} (--dry-run, nothing changed)`)
      process.exit(0)
    }
    git("merge", "--ff-only", "--quiet", branchRef)
    state.data.commit = git("rev-parse", "--short", picks[0])
  } else {
    state.data.commit = rebuild(base)
  }
  delete state.data.held
  saveState()
  console.log(
    `back on main: ${listed}${base === head ? "" : `, as one commit ${state.data.commit}`}. Run publish-night.ts next; ${branchName} can be deleted once that is confirmed`,
  )
  process.exit(0)
}

if (state.data?.held) fail(`this episode is already held on ${state.data.held}`)
const recorded = state.data?.commit
const commit = recorded ? git("rev-parse", "--verify", `${recorded}^{commit}`) : null
const fetched = run("fetch", "--quiet", "origin", "main")
if (fetched.status !== 0)
  console.error(`! git fetch failed; using the last origin/main fetched: ${fetched.stderr.trim()}`)
const ahead = git("log", "--format=%H%x09%h%x09%s", "origin/main..HEAD")
  .split("\n")
  .filter(Boolean)
  .map(line => {
    const [hash, short, ...subject] = line.split("\t")
    const files = git("diff-tree", "--no-commit-id", "--name-only", "-r", hash).split("\n").filter(Boolean)
    return { hash, short, subject: subject.join("\t"), files }
  })

const refusals = holdRefusals({ slug, branch, commit, ahead, holdExists })
if (refusals.length) {
  console.log(`not held:\n${refusals.map(r => `- ${r}`).join("\n")}`)
  process.exit(2)
}

const moving = ahead.slice(0, ahead.findIndex(c => c.hash === commit) + 1)
const listed = moving.map(c => `${c.short} ${c.subject}`).join("; ")
if (dryRun) {
  console.log(`would hold: ${listed} → ${branchName} (--dry-run, nothing changed)`)
  process.exit(0)
}

git("branch", branchName, "HEAD")
const reset = run("reset", "--keep", `${commit}^`)
if (reset.status !== 0) {
  run("branch", "-D", branchName)
  fail(`main could not go back; deleted the new ${branchName}: ${(reset.stderr || reset.stdout).trim()}`)
}
state.data.held = branchName
saveState()
console.log(`held: ${listed} → ${branchName}, main is back at ${git("rev-parse", "--short", "HEAD")}`)
