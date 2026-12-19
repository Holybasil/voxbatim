#!/usr/bin/env node

/**
 * Translate an episode's captions into Chinese, into public/podcast-folder/<slug>/index.zh.json.
 *
 * Usage:
 *   node scripts/translate.ts <slug> [--force] [--dry-run] [--chunk 300] [--overlap 10] [--model opus]
 *
 * - **`--chunk` is a target, not a cap.** A tail under a quarter of it is spread over the batches
 *   before it, so a batch can reach 1.25× (see buildBatches).
 * - **Keyed by the English sentence, not by line number.** Re-splitting the transcript then keeps
 *   every unchanged sentence's translation and reports the changed ones as missing, instead of
 *   silently shifting the whole file by one. Same principle as how saved units are anchored.
 * - **Only missing sentences are translated.** Re-running after `align.ts` re-splits an episode
 *   costs one batch, not the whole file. --force re-translates everything.
 * - **All-or-nothing on write.** If the result does not cover every sentence currently in
 *   index.csv, nothing is written — a half-translated file would pass unnoticed and then show
 *   blanks mid-episode. Same rule align.ts follows for a failed trim.
 * - **Completed batches are banked in index.zh.partial.json, which keeps that rule from also being
 *   the checkpoint policy.** They were the same thing once, and a run that died on its last request
 *   threw away every earlier one — measured at 25 successful requests, $3.83 and an empty disk. The
 *   sidecar is read back on the next run, consumed by the final write, and deleted. index.zh.json is
 *   still never partial; only the recovery file is.
 * - Batches run **sequentially on purpose**: only a sequential run gets cache hits on the shared
 *   system prompt. See lib/claude-cli.ts.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { TRANSLATION_FILE } from "../shared/language.ts"
import { NO_TOKENS, type Tokens, addTokens, formatTokens, runClaude } from "./lib/claude-cli.ts"
import { readCsv } from "./lib/csv.ts"
import {
  DEFAULT_CHUNK,
  DEFAULT_OVERLAP,
  GLOSSARY_SCHEMA,
  GLOSSARY_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  buildBatches,
  buildGlossaryPrompt,
  buildUserPrompt,
  parseGlossary,
  parseTranslations,
  translationSchema,
} from "./lib/translate-prompt.ts"

const OUT_ROOT = "public/podcast-folder"
const FORMAT_VERSION = 1
const MAX_ATTEMPTS = 3
const MODEL_TIMEOUT_MS = 10 * 60_000

const log = (...a: unknown[]) => console.log(...a)
const warn = (...a: unknown[]) => console.warn("!", ...a)

const args = process.argv.slice(2)
const force = args.includes("--force")
const dryRun = args.includes("--dry-run")

const numberFlag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return fallback
  const value = Number(args[i + 1])
  if (!Number.isInteger(value) || value < 0) {
    console.error(`--${name} needs a non-negative integer, got ${JSON.stringify(args[i + 1])}`)
    process.exit(1)
  }
  return value
}

const chunk = numberFlag("chunk", DEFAULT_CHUNK)
const overlap = numberFlag("overlap", DEFAULT_OVERLAP)

const modelAt = args.indexOf("--model")
const modelFlag = modelAt === -1 ? undefined : args[modelAt + 1]
if (modelAt !== -1 && (!modelFlag || modelFlag.startsWith("--"))) {
  console.error("--model needs a model name or alias, e.g. --model sonnet")
  process.exit(1)
}

// Walked rather than filtered: a value-taking flag consumes the token after it, and indexOf-based
// lookahead would misread a slug that happens to equal an earlier argument.
const positional: string[] = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--chunk" || args[i] === "--overlap" || args[i] === "--model") i++
  else if (!args[i].startsWith("--")) positional.push(args[i])
}
const [slug] = positional

if (!slug) {
  console.error(
    "Usage: node scripts/translate.ts <slug> [--force] [--dry-run] [--chunk 300] [--overlap 10] [--model opus]",
  )
  process.exit(1)
}

const dir = join(OUT_ROOT, slug)
const csvPath = join(dir, "index.csv")
const outPath = join(dir, TRANSLATION_FILE)
/** Gitignored. Exists only between a failed batch and the retry that consumes it. */
const partialPath = join(dir, TRANSLATION_FILE.replace(/json$/, "partial.json"))

if (!existsSync(csvPath)) {
  console.error(`${csvPath} not found`)
  process.exit(1)
}

const sentences = readCsv(csvPath).map(r => r.text)
const metaPath = join(dir, "index.json")
const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf-8")) : {}
const listPath = join(OUT_ROOT, "index.json")
const listEntry = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf-8")).find(e => e.slug === slug) : null
const episode = { show: listEntry?.publisher, title: meta.name, description: meta.description }
// Deduplicated because the file is keyed by text: the same line said twice needs one translation.
const unique = [...new Set(sentences)]

const existing = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf-8")) : null

/*
 * What a previous run banked before it died. Tolerated rather than trusted: a truncated or corrupt
 * sidecar is a crash artefact and must not stop the retry, whereas a corrupt index.zh.json is a real
 * problem and is still left to throw above.
 */
const partial = (() => {
  if (force || !existsSync(partialPath)) return null
  try {
    return JSON.parse(readFileSync(partialPath, "utf-8"))
  } catch (e) {
    warn(`ignoring an unreadable ${partialPath}: ${(e as Error).message}`)
    return null
  }
})()

// The sidecar is newer than index.zh.json by construction, so it wins on a key both carry.
const translations = force ? {} : { ...(existing?.translations ?? {}), ...(partial?.translations ?? {}) }

let glossary = force ? null : (partial?.glossary ?? existing?.glossary ?? null)

const todo = unique.filter(s => typeof translations[s] !== "string" || !translations[s].trim())

// Orphans are translations of sentences the CSV no longer has. Computed here rather than only at the
// write, because "nothing to translate" and "nothing to do" are different questions and the exit
// below used to ask the first one. A trim only ever removes sentences, so it leaves orphans and
// nothing missing — which put the pruning below the one exit that case always took, and left the
// episode-data test as the only thing that noticed. Batches only ever add keys that are in `unique`,
// so this set cannot change while they run.
const orphans = Object.keys(translations).filter(k => !unique.includes(k))

log(`▸ ${slug}: ${sentences.length} lines, ${unique.length} unique, ${todo.length} to translate`)

/*
 * A sidecar counts as work even when nothing is missing and nothing is orphaned: its keys are merged
 * into `translations` above but are not necessarily in index.zh.json on disk yet, and taking this
 * exit would both skip that write and leave the sidecar behind forever.
 */
if (!todo.length && !orphans.length && !partial) {
  log("  nothing to do (--force to re-translate)")
  process.exit(0)
}
if (!todo.length)
  log(
    `  nothing to translate; rewriting${orphans.length ? ` to drop ${orphans.length} orphan(s)` : ""}${partial ? " to fold in the banked sentences" : ""}`,
  )

const batches = buildBatches(todo, { chunk, overlap })
log(
  `  ${batches.length} batch(es) of ${[...new Set(batches.map(b => b.targets.length))].join(" / ")} sentences, ${overlap} sentences of context each\n`,
)

if (dryRun) {
  log(buildUserPrompt(batches[0], episode, glossary).slice(0, 1200))
  log(`\n… ${batches.length} batches would run. Nothing written.`)
  process.exit(0)
}

/*
 * Both seeded from the sidecar, so a resumed run reports the whole effort rather than its own tail.
 * The tokens spent on the batches that died with the last run were still spent, and the models that
 * produced those translations still produced them.
 */
let tokens = Object.fromEntries(Object.keys(NO_TOKENS).map(k => [k, Number(partial?.tokens?.[k]) || 0])) as Tokens
/** Every model that actually answered. See resolvedModel in lib/claude-cli.ts. */
const modelsUsed = new Set(partial?.models ?? [])

/** Bank what is translated so far. Never fatal: this is recovery, not correctness. */
const bank = () => {
  try {
    const body = { models: [...modelsUsed].sort(), tokens, glossary, translations }
    writeFileSync(partialPath, `${JSON.stringify(body, null, 2)}\n`)
  } catch (e) {
    warn(`could not bank progress to ${partialPath}: ${(e as Error).message}`)
  }
}

if (partial) log(`  resuming: ${Object.keys(partial.translations ?? {}).length} sentence(s) banked by an earlier run\n`)

const askWithRetries = async (label, prompt, systemPrompt, jsonSchema, accept) => {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const reply = await runClaude(prompt, { systemPrompt, model: modelFlag, jsonSchema, timeoutMs: MODEL_TIMEOUT_MS })
      tokens = addTokens(tokens, reply.tokens)
      if (reply.model) modelsUsed.add(reply.model)
      accept(reply)
      bank()
      return true
    } catch (err) {
      warn(`${label} attempt ${attempt}/${MAX_ATTEMPTS} failed: ${(err as Error).message}`)
    }
  }
  return false
}

if (todo.length && !glossary) {
  const ok = await askWithRetries(
    "  [glossary]",
    buildGlossaryPrompt(unique, episode),
    GLOSSARY_SYSTEM_PROMPT,
    GLOSSARY_SCHEMA,
    reply => {
      glossary = parseGlossary(reply.structured)
      log(`  [glossary] ${Object.keys(glossary).length} terms · ${formatTokens(reply.tokens)}`)
    },
  )
  if (!ok) {
    console.error(`\nGiving up on the glossary. ${outPath} is unchanged.`)
    process.exit(1)
  }
} else if (glossary) log(`  reusing the stored glossary: ${Object.keys(glossary).length} terms\n`)

for (const [i, batch] of batches.entries()) {
  const label = `  [${i + 1}/${batches.length}]`
  const ok = await askWithRetries(
    label,
    buildUserPrompt(batch, episode, glossary),
    SYSTEM_PROMPT,
    translationSchema(batch.targets.length),
    reply => {
      const out = parseTranslations(reply.structured, batch.targets.length)
      batch.targets.forEach((sentence, j) => (translations[sentence] = out[j]))
      log(`${label} ${batch.targets.length} lines · ${formatTokens(reply.tokens)}`)
    },
  )

  if (!ok) {
    // Bail rather than write a file with holes in it — see the all-or-nothing note up top. The
    // earlier batches are not lost with it: they are in the sidecar, and the message says so rather
    // than telling someone to "resume from what is on disk" when nothing was on disk.
    console.error(`\nGiving up on batch ${i + 1}. ${outPath} is unchanged.`)
    if (i > 0) console.error(`  ${i} completed batch(es) are banked in ${partialPath}; re-run to resume from them.`)
    process.exit(1)
  }
}

// The invariant the episode-data test also enforces: every sentence in the current CSV has a
// translation. Checked here too so a bad run never reaches disk in the first place.
const stillMissing = unique.filter(s => typeof translations[s] !== "string" || !translations[s].trim())
if (stillMissing.length) {
  console.error(`\n${stillMissing.length} sentence(s) still untranslated after all batches. Nothing written.`)
  for (const s of stillMissing.slice(0, 5)) console.error(`  ${JSON.stringify(s.slice(0, 70))}`)
  process.exit(1)
}

// Orphans are dropped, not kept: they are translations of sentences that no longer exist, and
// keeping them would let the file drift further from the CSV with every re-split.
for (const k of orphans) delete translations[k]

/*
 * Observed, never assumed — `--model opus` is an alias the CLI resolves, so the flag says what was
 * asked for and not what answered.
 *
 * The fallback is the prune-only run, which makes no request at all and therefore observes nothing:
 * carry the existing value rather than overwrite a real record with null. Null only when no call has
 * ever been made for this episode, and that is a truthful "unknown".
 */
const model = modelsUsed.size ? [...modelsUsed].sort().join("+") : (existing?.model ?? null)

writeFileSync(
  outPath,
  JSON.stringify(
    {
      version: FORMAT_VERSION,
      model,
      generatedAt: new Date().toISOString(),
      ...(glossary && { glossary }),
      translations,
    },
    null,
    2,
  ) + "\n",
)

/*
 * Consumed, and only now: index.zh.json is complete and on disk, so the sidecar has nothing left to
 * protect. Deleting it earlier would open a window where a crash loses both. A failure to delete is
 * harmless — the next run reads it, finds every key already present, and translates nothing.
 */
if (existsSync(partialPath)) {
  try {
    rmSync(partialPath)
  } catch (e) {
    warn(`could not remove ${partialPath}: ${(e as Error).message}`)
  }
}

log(`\n▸ wrote ${outPath}`)
log(
  `  ${Object.keys(translations).length} translations${orphans.length ? `, dropped ${orphans.length} orphan(s)` : ""}`,
)
log(`  ${formatTokens(tokens)}${partial ? " (including the run this resumed)" : ""}`)
