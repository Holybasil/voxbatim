#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  COMMAND_LINE_TOOLS,
  TRANSCRIPT_FILE,
  compileEnvironments,
  jwtExpiry,
  parseEpisodeRef,
  parseTtml,
  transcriptText,
  transcriptsURL,
  ttmlAssetURL,
} from "./lib/apple-transcript.ts"

const USAGE =
  "Usage: node scripts/apple-transcript.ts <slug | apple-podcasts-episode-url | trackId> [--out <file>] [--format ttml|json|text] [--force]"
const OUT_ROOT = "public/podcast-folder"
const CACHE_DIR = join(homedir(), ".cache", "voxbatim")
const TOKEN_PATH = join(CACHE_DIR, "apple-podcasts-token")
const HELPER_SOURCE = join(dirname(fileURLToPath(import.meta.url)), "native", "apple-token.m")
const TOKEN_MARGIN_SECONDS = 3600
const HELPER_TIMEOUT_MS = 60_000
const DURATION_TOLERANCE = 2
const FORMATS = ["ttml", "json", "text"]

const progress = (...a: unknown[]) => console.error(...a)
const die: (message: string) => never = message => {
  console.error(`✗ ${message}`)
  process.exit(1)
}

interface Options {
  target: string | null
  out: string | null
  format: string | null
  force: boolean
}

function parseArgs(argv: string[]) {
  const opts: Options = { target: null, out: null, format: null, force: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--out") opts.out = argv[++i] ?? die("--out needs a file path")
    else if (a === "--format") opts.format = argv[++i] ?? die(`--format needs one of ${FORMATS.join(", ")}`)
    else if (a === "--force") opts.force = true
    else if (!a.startsWith("--") && !opts.target) opts.target = a
    else die(`Unrecognized argument: ${a}\n${USAGE}`)
  }
  if (!opts.target) die(`Missing episode\n${USAGE}`)
  if (opts.format && !FORMATS.includes(opts.format)) die(`--format must be one of ${FORMATS.join(", ")}`)
  return opts
}

function episodeRef(value: unknown, where?: string) {
  try {
    return parseEpisodeRef(value)
  } catch (err) {
    die(where ? `${where}: ${(err as Error).message}` : (err as Error).message)
  }
}

function resolveTarget(target: string) {
  const ref = episodeRef(target)
  if (ref) return { ref, slug: null, expected: null, dest: null }
  const metaPath = join(OUT_ROOT, target, "index.json")
  if (!existsSync(metaPath)) die(`${target} is not an Apple Podcasts episode link, a trackId, or a slug in ${OUT_ROOT}`)
  const meta = JSON.parse(readFileSync(metaPath, "utf-8"))
  const fromMeta = episodeRef(meta.url, metaPath)
  if (!fromMeta) die(`${metaPath} has no Apple Podcasts url`)
  return {
    ref: fromMeta,
    slug: target,
    expected: meta.sourceDurationSeconds ?? meta.durationSeconds ?? null,
    dest: join(OUT_ROOT, target, TRANSCRIPT_FILE),
  }
}

function compileHelper() {
  const source = readFileSync(HELPER_SOURCE)
  const digest = createHash("sha256").update(source).digest("hex").slice(0, 12)
  const binary = join(CACHE_DIR, `apple-token-${digest}`)
  if (existsSync(binary)) return binary
  mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 })
  const compile = env =>
    spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wno-objc-method-access",
        "-framework",
        "Foundation",
        "-F/System/Library/PrivateFrameworks",
        "-framework",
        "AppleMediaServices",
        "-o",
        binary,
        HELPER_SOURCE,
      ],
      { encoding: "utf8", env },
    )
  let result
  for (const env of compileEnvironments(process.env, existsSync(COMMAND_LINE_TOOLS))) {
    result = compile(env)
    if (result.error || result.status === 0) break
  }
  if (result.error)
    die(result.error.code === "ENOENT" ? "clang not found: install the Xcode command line tools" : result.error.message)
  if (result.status !== 0)
    die(
      `Compiling ${HELPER_SOURCE} failed:\n${result.stderr}\nAn Xcode older than macOS causes this: update Xcode, or install the Command Line Tools with xcode-select --install.`,
    )
  return binary
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

function cachedToken() {
  if (!existsSync(TOKEN_PATH)) return null
  const token = readFileSync(TOKEN_PATH, "utf-8").trim()
  const exp = jwtExpiry(token)
  return exp && exp - TOKEN_MARGIN_SECONDS > nowSeconds() ? token : null
}

function freshToken() {
  progress("   asking Apple's token service for a bearer token")
  const result = spawnSync(compileHelper(), [], { encoding: "utf8", timeout: HELPER_TIMEOUT_MS })
  if (result.error) die(`Token helper: ${result.error.message}`)
  const token = result.stdout.trim()
  const exp = jwtExpiry(token)
  if (result.status !== 0 || !exp)
    die(`Token helper failed (exit ${result.status}): ${result.stderr.trim() || "it printed no token"}`)
  mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 })
  writeFileSync(TOKEN_PATH, token, { mode: 0o600 })
  chmodSync(TOKEN_PATH, 0o600)
  progress(`   token valid until ${new Date(exp * 1000).toISOString()}`)
  return token
}

async function catalogResponse(ref, token) {
  const response = await fetch(transcriptsURL(ref), { headers: { Authorization: `Bearer ${token}` } })
  return { status: response.status, body: await response.json().catch(() => null) }
}

async function transcriptAssetURL(ref) {
  let answer = await catalogResponse(ref, cachedToken() ?? freshToken())
  if (answer.status === 401) answer = await catalogResponse(ref, freshToken())
  if (answer.status >= 400 && !answer.body?.errors) die(`Apple's catalog answered HTTP ${answer.status}`)
  try {
    return ttmlAssetURL(answer.body)
  } catch (err) {
    die(`${(err as Error).message} (HTTP ${answer.status})`)
  }
}

function writeAtomically(path: string, text: string) {
  const staging = `${path}.tmp`
  writeFileSync(staging, text)
  renameSync(staging, path)
}

const opts = parseArgs(process.argv.slice(2))
if (process.platform !== "darwin")
  die("Apple's token is signed by macOS private frameworks, so this only runs on a Mac")

const { ref, slug, expected, dest: defaultDest } = resolveTarget(opts.target!)
const dest = opts.out ?? defaultDest
const format = opts.format ?? (dest ? "ttml" : "text")

if (dest && existsSync(dest) && !opts.force) {
  progress(`▸ ${dest} is already present (--force to fetch it again)`)
  process.exit(0)
}

progress(`▸ ${slug ?? `episode ${ref.trackId}`} · trackId ${ref.trackId} · storefront ${ref.storefront}`)
const assetURL = await transcriptAssetURL(ref)
const asset = await fetch(assetURL)
if (!asset.ok) die(`Downloading the TTML failed: HTTP ${asset.status}`)
const ttml = await asset.text()

let parsed
try {
  parsed = parseTtml(ttml)
} catch (err) {
  die((err as Error).message)
}

const words = parsed.sentences.reduce((n, s) => n + s.words.length, 0)
const speakers = new Set(parsed.sentences.map(s => s.speaker).filter(Boolean)).size
progress(
  `   ${parsed.sentences.length} sentences · ${words} words · ${speakers} speaker(s) · ${parsed.duration ?? "?"}s of audio`,
)
if (expected && parsed.duration && Math.abs(parsed.duration - expected) > DURATION_TOLERANCE)
  progress(
    `   ⚠ Apple transcribed ${parsed.duration}s of audio; this episode was delivered as ${expected}s. ` +
      "Apple heard a different delivery (dynamic ads), so its timestamps are not on this episode's timeline.",
  )

const output =
  format === "ttml"
    ? ttml
    : format === "json"
      ? `${JSON.stringify({ trackId: ref.trackId, ...parsed }, null, 2)}\n`
      : transcriptText(parsed)

if (dest) {
  writeAtomically(dest, output)
  progress(`   wrote ${dest}`)
} else process.stdout.write(output)
